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
  let recording = false;
  let busy = false;
  let requestId = 0;

  function refreshControls() {
    const ready = native && bridge.voiceStudyModelReady();
    setup.hidden = !native || ready;
    setup.disabled = busy;
    record.hidden = !ready;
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

  open.addEventListener('click', () => {
    status.textContent = native ? '' : 'Type a question. The microphone needs the Android voice update.';
    refreshControls();
    dialog.showModal();
  });
  document.getElementById('voiceStudyClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    requestId++;
    recording = false;
    busy = false;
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
    const answers = findPassages(question, meds, lessons);
    results.replaceChildren(...answers.map(renderAnswer));
    status.textContent = answers.length
      ? 'Matching passages from your study library.'
      : 'No matching passage. Try the medication name or a shorter question.';
  });

  window.CoreNursingVoiceStudy = {
    receive(event) {
      if (!dialog.open || (event.id !== requestId && event.id !== 0)) return;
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
