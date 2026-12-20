시연 모드(로그인 화면의 "테스트 모드" 버튼 -> 비밀번호 0001) 전용 문제 세트입니다. 실제 운영용이 아닙니다.
- dictation/question_bank.json : 받아 말하기 15문장(난이도 5단계 x 3문장), 형식은 data/question_bank.json과 같습니다.
- recall_answer/question_bank.json : 기억하고 답변하기 지문 3개 x 질문 4개(출제할 때 질문 2개를 무작위로 고름).
- voice_reaction/voice_scripts.json, manifest.json, audio/ : 목소리 반응하기 대본 4개와 미리 만든 음성.
- speech_index.json, dictation/audio, recall_answer/audio : 받아 말하기 문장·기억하고 답변하기 지문·질문의 미리 만든 InJoon 음성.
다시 만들려면: python -m scripts.build_demo_content  (이미 만든 음성 파일은 건너뜁니다)
이 폴더의 파일은 일반 모드와 테스트 모드(0000)에서는 읽지 않으며, data/question_bank.d 같은 자동 합침 폴더에 넣지 않습니다.
