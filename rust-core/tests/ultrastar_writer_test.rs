//! Testes de integração do ultrastar_writer, usando um fixture baseado em
//! dados reais de teste ("Sangue Latino", validado manualmente no
//! UltraStar Deluxe/Play em 05/07/2026) para garantir que a portabilidade
//! Python -> Rust preserva o comportamento correto, incluindo os bugs já
//! corrigidos do lado Python (BPM bruto, #VERSION, quebras de frase,
//! espaçamento de sílabas).

use uskmaker_core::Song;

fn load_fixture() -> Song {
    Song::from_json_file("tests/fixtures/sample_song.json")
        .expect("deveria carregar o fixture de teste (tests/fixtures/sample_song.json)")
}

#[test]
fn parses_json_and_generates_valid_header() {
    let song = load_fixture();
    let txt = song.to_txt();

    assert!(
        txt.starts_with("#VERSION:1.0.0\n#TITLE:Sangue Latino\n#ARTIST:Rita Lee\n"),
        "header deve começar com VERSION, TITLE, ARTIST nessa ordem.\nSaída real:\n{}",
        txt
    );
    assert!(txt.contains("#MP3:Rita Lee - Sangue Latino.ogg\n"));
    // #AUDIO duplica o #MP3 de propósito: a spec v1 manda desconsiderar o
    // #MP3 quando o #AUDIO existe, e na v2 o #AUDIO vira core. Os dois
    // apontam para o MESMO arquivo - se um dia divergirem, é bug.
    assert!(txt.contains("#AUDIO:Rita Lee - Sangue Latino.ogg\n"));
    // #VOCALS/#INSTRUMENTAL são OPCIONAIS (opt-in do usuário): quando não
    // vieram no JSON, não podem aparecer no .txt apontando pra arquivo
    // nenhum - um header quebrado é pior que header ausente.
    assert!(!txt.contains("#VOCALS:"), "sem stems no JSON => sem header");
    assert!(!txt.contains("#INSTRUMENTAL:"));
    // BPM BRUTO, sem multiplicação por 4 - o bug histórico que causava
    // dessincronia de 4x (ver notas em ultrastar_writer.rs e no
    // beatgrid.py do lado Python).
    assert!(txt.contains("#BPM:123.05\n"), "BPM deve ser o valor bruto (123.05), não multiplicado por 4");
    assert!(txt.contains("#GAP:0\n"));
    assert!(txt.contains("#LANGUAGE:pt\n"));
    assert!(txt.contains("#CREATOR:USKMaker\n"));
}

#[test]
fn preserves_custom_creator_version() {
    let mut song = load_fixture();
    song.creator = "USKMaker v0.24.1".to_string();
    let txt = song.to_txt();
    assert!(txt.contains("#CREATOR:USKMaker v0.24.1\n"));
}

#[test]
fn preserves_negative_pitch_and_continuation_syllables() {
    let song = load_fixture();
    let txt = song.to_txt();

    // Pitch negativo (nota abaixo de C4) deve ser preservado como está
    assert!(txt.contains(": 266 2 -3 Ju\n"), "pitch negativo não preservado.\n{}", txt);

    // Sílaba de continuação com "~" e espaço à direita (fim de palavra)
    assert!(
        txt.contains(": 268 3 -1 ~rei \n"),
        "convenção de espaçamento (~  + espaço no fim da palavra) não preservada.\n{}",
        txt
    );
}

#[test]
fn preserves_freestyle_note_type() {
    let song = load_fixture();
    let txt = song.to_txt();

    assert!(
        txt.contains("F 471 1 0 é \n"),
        "nota tipo F (freestyle, baixa confiança de pitch) não preservada.\n{}",
        txt
    );
}

#[test]
fn inserts_phrase_break_marker_at_correct_position() {
    let song = load_fixture();
    let txt = song.to_txt();

    // phrase_breaks_after_index: [1] -> quebra depois da nota "~rei "
    // (índice 1), com o beat da PRÓXIMA nota (índice 2, start_beat=271)
    assert!(
        txt.contains("~rei \n- 271\n"),
        "marcador de quebra de frase ausente ou na posição errada.\n{}",
        txt
    );
}

#[test]
fn ends_with_e_marker() {
    let song = load_fixture();
    let txt = song.to_txt();
    assert!(txt.trim_end().ends_with('E'), "arquivo deve terminar com a linha 'E'");
}

#[test]
fn detects_forced_overlap() {
    let mut song = load_fixture();
    // força um overlap manualmente para testar o detector
    song.notes[0].duration_beats = 100;
    let warnings = song.validate_no_overlap();
    assert!(!warnings.is_empty(), "deveria detectar overlap forçado (nota 0 estendida além da nota 1)");
}

#[test]
fn find_overlaps_devolve_os_numeros_sem_texto() {
    // O app monta a frase no idioma do usuário a partir DESTES campos - por
    // isso eles importam mais que o texto em si.
    let mut song = load_fixture();
    song.notes[0].duration_beats = 100;
    let found = song.find_overlaps();
    assert_eq!(found.len(), 1, "deveria achar exatamente um overlap");
    let o = found[0];
    assert_eq!(o.first_index, 0);
    assert_eq!(o.second_index, 1);
    assert_eq!(o.first_end_beat, song.notes[0].start_beat + 100);
    assert_eq!(o.second_start_beat, song.notes[1].start_beat);
    assert!(o.second_start_beat < o.first_end_beat);
}

#[test]
fn no_overlap_in_clean_fixture() {
    let song = load_fixture();
    let warnings = song.validate_no_overlap();
    assert!(
        warnings.is_empty(),
        "fixture não deveria ter overlaps, mas encontrou: {:?}",
        warnings
    );
}

#[test]
fn overlap_em_dueto_so_conta_dentro_do_mesmo_cantor() {
    // Issue #52: P1 e P2 podem cantar ao mesmo tempo.
    let mut song = load_fixture();
    song.duet = true;
    song.notes.truncate(3);
    let spans = [(0, 10), (2, 2), (5, 2)];
    for (n, (start, dur)) in song.notes.iter_mut().zip(spans) {
        n.start_beat = start;
        n.duration_beats = dur;
    }
    let mut pairs = |singers: [i64; 3]| -> Vec<(usize, usize)> {
        for (n, s) in song.notes.iter_mut().zip(singers) {
            n.singer = s;
        }
        song.find_overlaps().iter().map(|o| (o.first_index, o.second_index)).collect()
    };
    assert!(pairs([2, 1, 1]).is_empty(), "cantores diferentes não conflitam");
    // nota do outro cantor no meio não esconde o conflito real
    assert_eq!(pairs([1, 2, 1]), vec![(0, 2)]);
    // "ambos" conflita com os dois, e o par repetido sai uma vez só
    assert_eq!(pairs([3, 1, 2]), vec![(0, 1), (0, 2)]);
    assert_eq!(pairs([3, 3, 1]), vec![(0, 1)]);
}

#[test]
fn duet_writes_p1_p2_headers_and_two_blocks() {
    let mut song = load_fixture();
    song.duet = true;
    song.p1_name = Some("Elton".to_string());
    song.p2_name = Some("Kiki".to_string());
    // atribui cantores: nota 0 -> P1, nota 1 -> ambos, nota 2 -> P2
    song.notes[0].singer = 1;
    song.notes[1].singer = 3;
    song.notes[2].singer = 2;
    for n in song.notes.iter_mut().skip(3) {
        n.singer = 1;
    }
    let txt = song.to_txt();

    // headers de dueto, na convenção da comunidade (#P1/#P2), entre ARTIST e MP3
    assert!(txt.contains("#ARTIST:Rita Lee\n#P1:Elton\n#P2:Kiki\n#MP3:"),
            "headers de dueto ausentes ou fora de posição.\n{}", txt);
    // corpo em dois blocos
    let p1 = txt.find("\nP1\n").expect("bloco P1 ausente");
    let p2 = txt.find("\nP2\n").expect("bloco P2 ausente");
    assert!(p1 < p2, "P1 deve vir antes de P2");
    // a nota "ambos" (índice 1) aparece nos DOIS blocos
    let both_line = format!(
        "{} {} {} {} {}",
        song.notes[1].note_type, song.notes[1].start_beat,
        song.notes[1].duration_beats, song.notes[1].pitch, song.notes[1].text
    );
    assert_eq!(txt.matches(&both_line).count(), 2,
               "nota 'ambos' deveria aparecer nos dois blocos.\n{}", txt);
    // a nota só-P2 (índice 2) NÃO aparece no bloco P1
    let p2_only = format!(
        "{} {} {} {} {}",
        song.notes[2].note_type, song.notes[2].start_beat,
        song.notes[2].duration_beats, song.notes[2].pitch, song.notes[2].text
    );
    let p1_block = &txt[p1..p2];
    assert!(!p1_block.contains(&p2_only),
            "nota exclusiva do P2 vazou pro bloco P1.\n{}", p1_block);
    assert!(txt.trim_end().ends_with('E'), "um único 'E' no fim");
}

#[test]
fn solo_output_unchanged_without_duet_flag() {
    // regressão: sem duet, nada de #P1/#P2 nem marcadores P1/P2
    let song = load_fixture();
    let txt = song.to_txt();
    assert!(!txt.contains("#P1:"), "solo não pode ter #P1");
    assert!(!txt.contains("\nP1\n"), "solo não pode ter bloco P1");
}

#[test]
fn format_number_matches_python_convention() {
    // Espelha exatamente Song._format_number do python-sidecar:
    // inteiro exato -> sem decimais; senão -> sempre 2 casas decimais.
    assert_eq!(Song::format_number(123.0), "123");
    assert_eq!(Song::format_number(123.05), "123.05");
    assert_eq!(Song::format_number(492.20), "492.20");
    assert_eq!(Song::format_number(0.0), "0");
}

#[test]
fn writes_url_tags_when_present() {
    let mut song = load_fixture();
    assert!(!song.to_txt().contains("#AUDIOURL:"));
    assert!(!song.to_txt().contains("#COVERURL:"));
    assert!(!song.to_txt().contains("#VIDEOURL:"));

    song.audio_url = Some("https://youtu.be/audio123".to_string());
    song.cover_url = Some("https://coverartarchive.org/front.jpg".to_string());
    song.video_url = Some("https://youtu.be/video123".to_string());

    let txt = song.to_txt();
    assert!(txt.contains("#AUDIOURL:https://youtu.be/audio123\n"));
    assert!(txt.contains("#COVERURL:https://coverartarchive.org/front.jpg\n"));
    assert!(txt.contains("#VIDEOURL:https://youtu.be/video123\n"));
}

#[test]
fn to_midi_generates_valid_smf_with_lyrics() {
    let song = load_fixture();
    let midi = song.to_midi();

    // Cabeçalho MThd
    assert_eq!(&midi[0..4], b"MThd");
    assert_eq!(u32::from_be_bytes([midi[4], midi[5], midi[6], midi[7]]), 6);
    // Solo = Formato 0
    assert_eq!(u16::from_be_bytes([midi[8], midi[9]]), 0);
    // 1 track
    assert_eq!(u16::from_be_bytes([midi[10], midi[11]]), 1);
    // PPQ = 480
    assert_eq!(u16::from_be_bytes([midi[12], midi[13]]), 480);

    // Track chunk MTrk
    assert_eq!(&midi[14..18], b"MTrk");

    // Conta NoteOn (0x90) e Lyric (0xFF 0x05)
    let non_freestyle_count = song.notes.iter().filter(|n| n.note_type != "F").count();
    let mut note_on_count = 0;
    let mut lyric_count = 0;

    let mut i = 18;
    while i < midi.len() {
        if midi[i] == 0x90 {
            note_on_count += 1;
        } else if i + 1 < midi.len() && midi[i] == 0xFF && midi[i + 1] == 0x05 {
            lyric_count += 1;
        }
        i += 1;
    }

    assert_eq!(note_on_count, non_freestyle_count);
    assert_eq!(lyric_count, song.notes.len());
}

#[test]
fn to_midi_duet_generates_format_1_three_tracks() {
    let mut song = load_fixture();
    song.duet = true;
    song.p1_name = Some("Cantor 1".to_string());
    song.p2_name = Some("Cantor 2".to_string());

    let midi = song.to_midi();
    assert_eq!(&midi[0..4], b"MThd");
    // Dueto = Formato 1
    assert_eq!(u16::from_be_bytes([midi[8], midi[9]]), 1);
    // 3 tracks (Conductor + P1 + P2)
    assert_eq!(u16::from_be_bytes([midi[10], midi[11]]), 3);
}

#[test]
fn writes_preview_and_medley_tags_when_present() {
    let mut song = load_fixture();
    let txt_without = song.to_txt();
    assert!(!txt_without.contains("#PREVIEWSTART:"));
    assert!(!txt_without.contains("#MEDLEYSTARTBEAT:"));
    assert!(!txt_without.contains("#MEDLEYENDBEAT:"));

    song.preview_start = Some(45.2);
    song.medley_start_beat = Some(120);
    song.medley_end_beat = Some(240);

    let txt_with = song.to_txt();
    assert!(txt_with.contains("#GAP:0\n#PREVIEWSTART:45.20\n#MEDLEYSTARTBEAT:120\n#MEDLEYENDBEAT:240\n"));
}

#[test]
fn writes_videogap_tag_when_present() {
    let mut song = load_fixture();
    let txt_without = song.to_txt();
    assert!(!txt_without.contains("#VIDEOGAP:"));

    song.video_filename = Some("clip.mp4".to_string());
    song.video_gap = Some(-2.5);

    let txt_with = song.to_txt();
    assert!(txt_with.contains("#VIDEO:clip.mp4\n#VIDEOGAP:-2.50\n"));
}

#[test]
fn writes_tags_header_when_present() {
    let mut song = load_fixture();
    assert!(!song.to_txt().contains("#TAGS:"));

    song.tags = Some("key: C major".to_string());
    let txt = song.to_txt();
    assert!(txt.contains("#TAGS:key: C major\n#CREATOR:"));
}

#[test]
fn parses_ultrastar_txt_and_roundtrips_notes() {
    let raw_txt = "#TITLE:Test Song\n\
#ARTIST:Test Artist\n\
#MP3:test.mp3\n\
#BPM:240.0\n\
#GAP:1500\n\
#TAGS:key: G major\n\
: 0 4 10 He\n\
: 4 4 12 llo\n\
- 8\n\
* 8 8 14  World\n\
E\n";

    let song = Song::from_txt_str(raw_txt).expect("Failed to parse valid UltraStar txt");
    assert_eq!(song.title, "Test Song");
    assert_eq!(song.artist, "Test Artist");
    assert_eq!(song.mp3_filename, "test.mp3");
    assert_eq!(song.bpm, 240.0);
    assert_eq!(song.gap_ms, 1500);
    assert_eq!(song.tags.as_deref(), Some("key: G major"));
    assert_eq!(song.notes.len(), 3);
    assert_eq!(song.notes[0].note_type, ":");
    assert_eq!(song.notes[0].text, "He");
    assert_eq!(song.notes[1].pitch, 12);
    assert_eq!(song.phrase_breaks_after_index, vec![1]);
    assert_eq!(song.notes[2].note_type, "*");
    assert_eq!(song.notes[2].text, " World");
}

#[test]
fn importar_e_salvar_nao_perde_headers_nem_a_posicao_das_quebras() {
    // Issue #58: 57% dos charts da biblioteca perdiam header ao salvar.
    let song = Song::from_txt_str(
        "\u{feff}#TITLE:T\n#ARTIST:A\n#AUDIO:so-audio.ogg\n#BPM:300\n#GAP:0\n#PREVIEWSTART:12.50\n\
#EDITION:Demo\n#START:1.5\n#END:90000\n#ENCODING:CP1252\n: 0 4 1 la\n- 6\n: 10 2 1 la\nE\n",
    )
    .unwrap();
    assert_eq!(song.title, "T"); // BOM não esconde o 1º header
    assert_eq!(song.mp3_filename, "so-audio.ogg");
    let json = serde_json::to_string(&song).unwrap();
    let mut song = Song::from_json_str(&json).unwrap();
    let txt = song.to_txt();
    for line in ["#PREVIEWSTART:12.50", "#EDITION:Demo", "#START:1.5", "#END:90000", "- 6"] {
        assert!(txt.lines().any(|l| l == line), "faltou {line}:\n{txt}");
    }
    assert!(!txt.contains("#ENCODING"));
    // nota esticada por cima da quebra: volta a valer o início da seguinte
    song.notes[0].duration_beats = 8;
    assert!(song.to_txt().contains("- 10"));
}

#[test]
fn dueto_importado_fica_em_ordem_e_volta_igual() {
    let corpo = "P1\n: 0 2 1 a\n- 3\n: 10 2 1 junto\n- 13\n: 20 2 1 b\nP2\n: 4 2 1 c\n- 8\n: 10 2 1 junto\n- 13\n: 30 2 1 d\nE";
    let song =
        Song::from_txt_str(&format!("#TITLE:T\n#ARTIST:A\n#MP3:a\n#BPM:300\n{corpo}")).unwrap();
    let ordem: Vec<_> = song.notes.iter().map(|n| (n.start_beat, n.singer)).collect();
    assert_eq!(ordem, [(0, 1), (4, 2), (10, 3), (20, 1), (30, 2)]);
    assert!(song.to_txt().ends_with(corpo), "{}", song.to_txt());
}

#[test]
fn header_p1_sem_bloco_nao_vira_dueto() {
    let song =
        Song::from_txt_str("#TITLE:T\n#ARTIST:A\n#P1:X\n#BPM:300\n: 0 2 1 la\nE").unwrap();
    assert!(!song.duet);
    assert!(song.to_txt().contains(": 0 2 1 la"));
}

#[test]
fn relative_vira_beat_absoluto() {
    let song = Song::from_txt_str(
        "#TITLE:T\n#ARTIST:A\n#BPM:300\n#RELATIVE:yes\n: 0 2 1 a\n- 4 10\n: 0 2 1 b\n- 3 5\n: 1 2 1 c\nE",
    )
    .unwrap();
    let starts: Vec<_> = song.notes.iter().map(|n| n.start_beat).collect();
    assert_eq!(starts, [0, 10, 16]);
    let txt = song.to_txt();
    assert!(!txt.contains("RELATIVE") && txt.contains("\n- 4\n") && txt.contains("\n- 13\n"));
}

#[test]
fn le_windows_1252() {
    assert_eq!(uskmaker_core::decode_txt(b"cora\xe7\xe3o \x96 \x80"), "coração – €");
    assert_eq!(uskmaker_core::decode_txt("coração".as_bytes()), "coração");
}

#[test]
fn youtube_id_extracts_from_common_links() {
    use uskmaker_core::youtube_id;
    let id = Some("dQw4w9WgXcQ".to_string());
    for url in [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&list=PL123",
        "https://m.youtube.com/watch?v=dQw4w9WgXcQ#t=30",
        "https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=abc",
        "https://youtu.be/dQw4w9WgXcQ?si=xyz&t=12",
        "youtu.be/dQw4w9WgXcQ",
        "https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share",
        "https://www.youtube.com/embed/dQw4w9WgXcQ",
        "https://www.youtube.com/live/dQw4w9WgXcQ",
    ] {
        assert_eq!(youtube_id(url), id, "{url}");
    }
    for url in [
        "https://vimeo.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=short",
        "https://www.youtube.com/@canal",
        "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
        "",
    ] {
        assert_eq!(youtube_id(url), None, "{url}");
    }
}

#[test]
fn usdb_txt_uses_video_meta_tags_and_crlf() {
    let mut song = load_fixture();
    song.cover_filename = Some("capa.jpg".into());
    song.video_filename = Some("clipe.mp4".into());
    song.vocals_filename = Some("voz.ogg".into());
    song.audio_url = Some("https://youtu.be/AAAAAAAAAAA".into());
    song.video_url = Some("https://www.youtube.com/watch?v=BBBBBBBBBBB&t=3".into());
    song.cover_url = Some("https://img.example/a,b.jpg".into());
    song.video_gap = Some(1.5);
    let txt = song.to_usdb_txt();
    assert!(txt.contains("\r\n#VIDEO:a=AAAAAAAAAAA,v=BBBBBBBBBBB,co=https://img.example/a%2Cb.jpg\r\n"), "{txt}");
    assert!(txt.contains("#VIDEOGAP:1.50\r\n"));
    for tag in ["#MP3:", "#AUDIO", "#COVER", "#BACKGROUND:", "#VOCALS:", "#INSTRUMENTAL:", "#VIDEOURL:", "clipe.mp4"] {
        assert!(!txt.contains(tag), "{tag} não devia sair:\n{txt}");
    }
    assert!(!txt.replace("\r\n", "").contains('\n'), "só CRLF");
    assert!(txt.ends_with("E\r\n"));
    // mesmo corpo de notas do .txt normal
    assert_eq!(song.to_txt().lines().last(), txt.lines().last());

    // áudio e clipe do mesmo vídeo: só v=; sem link do YouTube: sem #VIDEO
    song.video_url = song.audio_url.clone();
    song.cover_url = None;
    assert!(song.to_usdb_txt().contains("\r\n#VIDEO:v=AAAAAAAAAAA\r\n"));
    song.audio_url = None;
    song.video_url = None;
    let txt = song.to_usdb_txt();
    assert!(!txt.contains("#VIDEO"), "{txt}");
}
