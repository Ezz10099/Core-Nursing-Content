(() => {
  'use strict';

  const ignored = new Set(('a an and about are can could do does for from how i in is it me of on or should tell the to use what when where which why with would you ' +
    'ايش شو ما ماذا متى كيف هل لي عن من في على هي هو مع هذا هذه هاد هاي احكي اشرح بدي اعرف عند استخدام الذي او وهل').split(' '));
  const aliases = {
    'ديجوكسين': 'digoxin', 'الديجوكسين': 'digoxin', 'ديغوكسين': 'digoxin', 'الديغوكسين': 'digoxin', 'اميودارون': 'amiodarone',
    'اميو دارون': 'amiodarone', 'ادينوسين': 'adenosine', 'هيبارين': 'heparin',
    'لازيكس': 'lasix', 'لازكس': 'lasix', 'فوروسيميد': 'furosemide',
    'كسور': 'fracture', 'كسر': 'fracture', 'عظمي': 'bone',
    'المراقبه': 'monitoring', 'مراقبه': 'monitoring', 'نراقب': 'monitoring', 'اراقب': 'monitoring', 'اراقبه': 'monitoring',
    'الاستعمال': 'indications', 'دواعي': 'indications', 'الجرعه': 'dose', 'جرعه': 'dose',
    'اليه': 'mechanism', 'اليه العمل': 'mechanism', 'تثبيت خارجي': 'external fixation',
    'تثبيت داخلي': 'internal fixation'
  };

  function normalize(text) {
    return String(text || '').toLowerCase()
      .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function questionWords(question) {
    let text = normalize(question);
    for (const [word, replacement] of Object.entries(aliases).sort(([a], [b]) => b.length - a.length)) {
      text = (' ' + text + ' ').replaceAll(' ' + word + ' ', ' ' + replacement + ' ').trim();
    }
    return [...new Set(text.split(/\s+/).filter(word => word.length > 1 && !ignored.has(word)))];
  }

  function words(text) {
    return new Set(normalize(text).split(' '));
  }

  function hasWord(set, word) {
    if (set.has(word)) return true;
    if (!/^[a-z]{4,}$/.test(word)) return false;
    return set.has(word + 's') || set.has(word + 'es') ||
      (word.endsWith('s') && set.has(word.slice(0, -1)));
  }

  function medicationSections(medication) {
    return [
      ['Main use', medication.use, 'indications indication used give'],
      ['Nursing considerations', medication.monitor, 'monitoring monitor check assess pulse hold'],
      ['Mechanism of action', medication.mechanism, 'mechanism works action'],
      ['Form & administration', medication.administration, 'administration administer dilution infusion route dose dosage'],
      ['Essential rationale', medication.why, 'rationale reason'],
      ['Drug class', medication.drugclass, 'classification class']
    ].map(([label, text, keywords]) => ({ label, text, keywords }));
  }

  function findPassages(question, medications, lessons) {
    const terms = questionWords(question);
    if (!terms.length || terms.length > 18) return [];

    const materials = [
      ...medications.map(med => ({
        id: med.id, kind: 'med', title: med.name, names: [med.name, med.alt, med.id].filter(Boolean).join(' '),
        sections: medicationSections(med)
      })),
      ...lessons.map(lesson => ({
        id: lesson.id, kind: 'lesson', title: lesson.title, names: lesson.title,
        sections: lesson.sections.filter(section => section.display !== 'reveal')
      }))
    ];

    const matches = [];
    const medicationNames = words(materials.filter(material => material.kind === 'med')
      .map(material => material.names).join(' '));
    const namedMedication = terms.some(term => term.length >= 4 && hasWord(medicationNames, term));
    for (const material of materials) {
      const title = words(material.names);
      if (namedMedication && material.kind === 'med' &&
          !terms.some(term => term.length >= 4 && hasWord(title, term))) continue;
      for (const section of material.sections) {
        const passage = section.display === 'split'
          ? [section.leftText, section.rightText].filter(Boolean).join('\n\n')
          : section.text;
        if (typeof passage !== 'string' || !passage.trim()) continue;
        const heading = words([section.label, section.keywords].filter(Boolean).join(' '));
        const body = words(passage);
        let hits = 0;
        let score = 0;
        for (const term of terms) {
          const weight = (hasWord(title, term) ? 8 : 0) + (hasWord(heading, term) ? 6 : 0) +
            (hasWord(body, term) ? 1 : 0);
          hits += Number(weight > 0);
          score += weight;
        }
        if (hits === terms.length && score >= 5) {
          matches.push({ id: material.id, kind: material.kind, title: material.title,
            label: section.label, passage, score });
        }
      }
    }
    return matches.sort((a, b) => b.score - a.score).slice(0, 3);
  }

  const dialog = document.getElementById('voiceStudyDialog');
  const open = document.getElementById('openVoiceStudy');
  if (!dialog || !open) return;
  if (typeof dialog.showModal !== 'function') {
    open.hidden = true;
    return;
  }

  const input = document.getElementById('voiceStudyQuestion');
  const status = document.getElementById('voiceStudyStatus');
  const record = document.getElementById('voiceStudyRecord');
  const setup = document.getElementById('voiceStudySetup');
  const results = document.getElementById('voiceStudyResults');
  const bridge = window.CoreNursingAndroid;
  const native = nativeHasCapability('offline-voice-study-v1') && typeof bridge.voiceStudyStart === 'function';
  const liveButton = document.getElementById('voiceStudyLive');
  const reviewButton = document.getElementById('voiceStudyReview');
  const liveHint = document.getElementById('voiceStudyLiveHint');
  const liveSupported = nativeHasCapability('live-voice-study-v1') &&
    typeof bridge?.voiceStudyListen === 'function' && typeof bridge?.voiceStudyReply === 'function';
  const liveKey = 'core-nursing-live-review-v1';
  let profile = { language: 'en', current: '', completed: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(liveKey));
    if (saved && ['ar', 'en'].includes(saved.language) && Array.isArray(saved.completed)) {
      profile = { ...profile, ...saved };
    }
  } catch (_) {}
  let phase = '';
  let current = null;
  let reviewed = 0;
  let reviewSeen = new Set();
  let lastReply = '';
  const voicePack = document.getElementById('voicePackSettings');
  const voicePackStatus = document.getElementById('voicePackStatus');
  const voicePackDownload = document.getElementById('voicePackDownload');
  const voicePackSelect = document.getElementById('voicePackSelect');
  const voicePackChoice = document.getElementById('voicePackChoice');
  const supportsVoicePack = nativeHasCapability('natural-voice-pack-v1') &&
    typeof bridge?.voicePackStatus === 'function';
  let voicePackTimer;
  if (supportsVoicePack) {
    voicePack.hidden = false;
    voicePackDownload.addEventListener('click', () => {
      voicePackDownload.disabled = true;
      bridge.voicePackDownload();
      voicePackStatus.textContent = 'Starting voice pack download…';
    });
    voicePackSelect.addEventListener('change', () =>
      bridge.voicePackSelect(Number(voicePackSelect.value)));
  }

  function refreshVoicePack() {
    if (!supportsVoicePack) return;
    try {
      const pack = JSON.parse(bridge.voicePackStatus());
      const ready = pack.state === 'ready';
      voicePackDownload.hidden = ready;
      voicePackDownload.disabled = pack.state !== 'available';
      voicePackChoice.hidden = !ready;
      if (ready) voicePackSelect.value = String(pack.voice);
      if (pack.state === 'downloading') voicePackStatus.textContent = `Downloading… ${pack.progress}%`;
      else if (pack.state === 'waiting') voicePackStatus.textContent = `Waiting for connection · ${pack.progress}%`;
      else if (pack.state === 'installing') voicePackStatus.textContent = 'Verifying and preparing the voices…';
      else voicePackStatus.textContent = pack.message || (ready
        ? 'Both voices are available offline.'
        : 'Optional English and Arabic voices. The download can continue in the background.');
    } catch (_) {
      voicePackStatus.textContent = 'The voice pack is unavailable right now.';
    }
  }

  let recording = false;
  let busy = false;
  let requestId = 0;

  function refreshControls() {
    const ready = native && bridge.voiceStudyModelReady();
    setup.hidden = !native || ready;
    setup.disabled = busy;
    record.hidden = !ready || !!phase;
    liveButton.hidden = !ready || !liveSupported;
    reviewButton.hidden = liveButton.hidden || !!phase;
    liveHint.hidden = liveButton.hidden;
    liveButton.disabled = busy && !phase;
    reviewButton.disabled = busy;
    liveButton.textContent = phase === 'speaking' ? 'Interrupt' :
      phase === 'paused' ? 'Resume voice' : phase ? 'Pause voice' : 'Start live tutor';
    record.disabled = busy && !recording;
    record.textContent = recording ? 'Stop recording' : 'Tap to speak';
    record.setAttribute('aria-pressed', String(recording));
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function localVoice(text) {
    const language = /[\u0600-\u06ff]/.test(text) ? 'ar' : 'en';
    return window.speechSynthesis?.getVoices().find(voice =>
      voice.localService && voice.lang.toLowerCase().split('-')[0] === language);
  }

  function renderAnswer(result) {
    const card = element('article', '', 'item voice-study-result');
    card.append(element('h3', result.title), element('p', result.label, 'note'),
      element('p', result.passage, 'voice-study-passage'));
    const actions = element('div', '', 'tools');
    const source = element('button', 'Open study material');
    source.type = 'button';
    source.addEventListener('click', () => {
      dialog.close();
      if (result.kind === 'med') {
        showTab('library');
        openMed(result.id);
      } else {
        showTab('clinical');
        openLesson(result.id);
      }
    });
    actions.append(source);
    if (native || localVoice(result.passage)) {
      const listen = element('button', 'Read aloud');
      listen.type = 'button';
      listen.addEventListener('click', () => {
        if (phase) {
          bridge.voiceStudyCancel();
          reply(result.passage, { keepResult: true });
          return;
        }
        if (native) {
          bridge.voiceStudySpeak(result.passage);
          return;
        }
        const voice = localVoice(result.passage);
        if (!voice) return;
        const speech = new SpeechSynthesisUtterance(result.passage);
        speech.voice = voice;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(speech);
      });
      actions.append(listen);
    }
    card.append(actions);
    return card;
  }

  const phrase = (english, arabic) => profile.language === 'ar' ? arabic : english;

  function remember() {
    try { localStorage.setItem(liveKey, JSON.stringify(profile)); } catch (_) {}
  }

  function listen() {
    phase = 'listening';
    status.textContent = phrase('Listening. Speak when ready.', 'أسمعك. احكي لما تكون جاهز.');
    refreshControls();
    bridge.voiceStudyListen(++requestId);
  }

  function pause(message = phrase('Voice paused.', 'تم إيقاف الصوت مؤقتًا.')) {
    requestId++;
    phase = 'paused';
    bridge.voiceStudyCancel();
    status.textContent = message;
    refreshControls();
  }

  function reply(text, { keepResult = false } = {}) {
    lastReply = text;
    if (!keepResult) results.replaceChildren(element('p', text, 'voice-study-passage'));
    phase = 'speaking';
    status.textContent = phrase('Tutor is speaking.', 'المساعد يحكي الآن.');
    refreshControls();
    bridge.voiceStudyReply(++requestId, text);
  }

  function reviewQuestions() {
    const available = window.CoreNursingExams?.reviewRows() || [];
    const missed = available.map(({ q, bank }) => ({ q, bank }));
    const fallback = (window.CoreNursingExamData?.banks || [])
      .filter(bank => window.CoreNursingReadiness?.status(bank.itemId) === 'complete' &&
        (!bank.capabilityRequirement || nativeHasCapability(bank.capabilityRequirement)))
      .flatMap(bank => (bank.exams.find(exam => exam.stage === 'comprehensive')?.questions || [])
        .filter(q => q.criticalForSafety).slice(0, 2).map(q => ({ q, bank })));
    const unique = new Map();
    for (const item of [...missed, ...fallback]) {
      const q = item.q;
      if (q?.id && q.format === 'single-best-answer' && q.choices?.some(choice => choice.id === q.answerKey) &&
          !unique.has(q.id)) unique.set(q.id, item);
    }
    return [...unique.values()];
  }

  function showReview() {
    if (!current) return;
    const { q, bank } = current;
    const card = element('article', '', 'item voice-study-result');
    card.append(element('p', bank.title, 'note'), element('h3', q.stem));
    const actions = element('div', '', 'tools');
    for (const choice of q.choices) {
      const option = element('button', choice.id + '. ' + choice.text);
      option.type = 'button';
      option.addEventListener('click', () => {
        if (phase === 'speaking' || phase === 'listening') bridge.voiceStudyCancel();
        gradeReview(choice);
      });
      actions.append(option);
    }
    card.append(actions);
    results.replaceChildren(card);
    profile.current = q.id;
    reviewSeen.add(q.id);
    remember();
    reply(q.stem + '\n' + q.choices.map(choice => choice.id + '. ' + choice.text).join('\n'),
      { keepResult: true });
  }

  function nextReview(resume = false) {
    const questions = reviewQuestions();
    const next = (resume ? questions.find(item => item.q.id === profile.current) : null) ||
      questions.find(item => !reviewSeen.has(item.q.id) && !profile.completed.includes(item.q.id));
    current = reviewed < 3 ? next : null;
    if (!current && resume && questions.length && questions.every(item => profile.completed.includes(item.q.id))) {
      profile.completed = [];
      current = questions[0];
    }
    if (current) {
      showReview();
      return;
    }
    profile.current = '';
    remember();
    reply(questions.length
      ? phrase('Quick review complete. Ask a study question or say review to start again.',
        'خلصت المراجعة السريعة. اسأل عن موضوع أو قل مراجعة.')
      : phrase('I do not have a review question ready. Ask me about a downloaded lesson.',
        'ما في سؤال مراجعة جاهز. اسألني عن درس محمّل.'));
  }

  function gradeReview(choice) {
    if (!current) return;
    const { q } = current;
    const correct = q.choices.find(option => option.id === q.answerKey);
    const right = choice?.id === correct.id;
    const previous = q.id;
    current = null;
    reviewed++;
    profile.current = '';
    if (right) profile.completed = [...new Set([...profile.completed, previous])].slice(-60);
    remember();
    const feedback = right ? 'Correct.' : 'The answer is';
    const followUp = 'Say next for another question.';
    reply([feedback, correct.text + '.', correct.explanation, followUp].filter(Boolean).join(' '));
  }

  function liveTurn(text) {
    const command = normalize(text);
    const unsure = /^(unsure|not sure|i dont know|i don t know|ما بعرف|مش متاكد|لا اعرف)$/.test(command);
    if (current && unsure) {
      gradeReview(null);
      return;
    }
    if (/^(?:please )?(wait|pause|stop|hold on|استني|استنى|انتظر|وقف|لحظه|ثانيه)$/.test(command)) {
      pause();
    } else if (/^(arabic|speak arabic|in arabic|بالعربي|عربي|احكي عربي)$/.test(command)) {
      profile.language = 'ar';
      remember();
      reply('تمام. اسألني عن درس أو قل مراجعة. نصوص الأسئلة الأصلية بالإنجليزي.');
    } else if (/^(english|speak english|in english|انجليزي|بالانجليزي)$/.test(command)) {
      profile.language = 'en';
      remember();
      reply('English is on. Ask a study question or say review.');
    } else if (/^(again|repeat|repeat that|عيد|اعد|كرر|مره ثانيه)$/.test(command) && lastReply) {
      reply(lastReply, { keepResult: true });
    } else if (/^(review|start review|quick review|five minute review|review weak topics|مراجعه|راجع معي|راجع)$/.test(command)) {
      reviewed = 0;
      reviewSeen.clear();
      nextReview(true);
    } else if (/^(next|next question|skip|التالي|السوال التالي|تخطي)$/.test(command)) {
      current = null;
      nextReview();
    } else if (current) {
      const aliases = { 'اي': 'a', 'الف': 'a', 'بيه': 'b', 'باء': 'b', 'سي': 'c', 'جيم': 'c', 'دي': 'd', 'دال': 'd' };
      const key = command.replace(/^(option|choice|answer|الخيار) /, '');
      const choice = current.q.choices.find(option =>
        option.id.toLowerCase() === (aliases[key] || key) || normalize(option.text) === command);
      if (choice) gradeReview(choice);
      else reply(phrase('Say the choice letter, or say unsure to hear the explanation.',
        'قل حرف الخيار، أو قل مش متأكد عشان تسمع الشرح.'), { keepResult: true });
    } else {
      const passages = findPassages(text, meds, lessons);
      if (passages.length) {
        results.replaceChildren(...passages.map(renderAnswer));
        reply(passages[0].passage, { keepResult: true });
      } else {
        reply(phrase('I could not find that in your study library. Try the medication or lesson name.',
          'ما لقيت الجواب في موادك. جرّب اسم الدواء أو الدرس.'));
      }
    }
  }

  liveButton.addEventListener('click', () => {
    if (phase === 'speaking') {
      pause();
      const id = requestId;
      setTimeout(() => {
        if (dialog.open && requestId === id) listen();
      }, 180);
    } else if (phase && phase !== 'paused') {
      pause();
    } else {
      listen();
    }
  });

  reviewButton.addEventListener('click', () => {
    reviewed = 0;
    reviewSeen.clear();
    nextReview(true);
  });

  open.addEventListener('click', () => {
    status.textContent = native ? '' : 'Type a question. The microphone needs the Android voice update.';
    refreshControls();
    dialog.showModal();
    if (supportsVoicePack) {
      refreshVoicePack();
      voicePackTimer = setInterval(refreshVoicePack, 1400);
    }
  });
  document.getElementById('voiceStudyClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    clearInterval(voicePackTimer);
    requestId++;
    recording = false;
    busy = false;
    phase = '';
    current = null;
    reviewed = 0;
    reviewSeen.clear();
    lastReply = '';
    if (native) bridge.voiceStudyCancel();
    else window.speechSynthesis?.cancel();
    input.value = '';
    results.replaceChildren();
  });
  setup.addEventListener('click', () => {
    busy = true;
    status.textContent = 'Downloading the voice model…';
    refreshControls();
    bridge.voiceStudySetup(++requestId);
  });
  record.addEventListener('click', () => {
    if (recording) {
      recording = false;
      status.textContent = 'Transcribing on your phone…';
      bridge.voiceStudyStop(requestId);
    } else {
      busy = true;
      status.textContent = 'Opening the microphone…';
      bridge.voiceStudyStart(++requestId);
    }
    refreshControls();
  });
  document.getElementById('voiceStudyForm').addEventListener('submit', event => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || busy) return;
    if (phase) {
      if (phase === 'paused') liveTurn(question);
      return;
    }
    const answers = findPassages(question, meds, lessons);
    results.replaceChildren(...answers.map(renderAnswer));
    status.textContent = answers.length
      ? 'Matching passages from your study library.'
      : 'No matching passage. Try the medication name or a shorter question.';
  });

  window.CoreNursingVoiceStudy = {
    receive(event) {
      if (!dialog.open || (event.id !== requestId && event.id !== 0)) return;
      if (phase && event.id !== 0) {
        if (event.type === 'transcript') {
          input.value = event.text;
          liveTurn(event.text);
        } else if (event.type === 'spoken') {
          listen();
        } else if (event.type === 'transcribing') {
          phase = 'transcribing';
          status.textContent = phrase('Transcribing on your phone…', 'يتم تحويل الصوت إلى نص…');
          refreshControls();
        } else if (event.type === 'idle' || event.type === 'error' || event.type === 'speech-unavailable') {
          pause(event.message);
        }
        return;
      }
      if (event.type === 'recording') {
        recording = true;
        status.textContent = 'Listening… tap to stop.';
      } else if (event.type === 'transcribing') {
        recording = false;
        status.textContent = 'Transcribing on your phone…';
      } else {
        if (event.id !== 0) {
          recording = false;
          busy = false;
        }
        status.textContent = event.message || '';
        if (event.type === 'transcript') {
          input.value = event.text;
          input.focus();
        }
      }
      refreshControls();
    }
  };
})();
