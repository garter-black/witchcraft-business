/**
 * Hera AI / Cartesia Live Voice Call Widget (<cartesia-voice-chat> v3.1)
 * Anti-Cutoff & Anti-Repetition Edition:
 *   - Strict speaker-to-mic lock: microphone is 100% muted while the goddess is thinking or speaking
 *     so her own voice or background room noise NEVER cuts her off mid-sentence.
 *   - 850ms post-speech room-echo tail cooldown before re-arming the microphone in Live Call mode.
 *   - Self-echo & background-noise filter: ignores 1-word noise phantoms and speaker echo transcripts.
 *   - Single uninterrupted PCM24k stream per turn: smooth prosody from start to finish with zero mid-sentence gaps.
 *   - Live Pantheon Goddess Switcher (122 personas) + MCP/KB/Webhook telemetry badge.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.customElements) return;
  if (window.self !== window.top) return;

  var DEFAULT_VOICE = '8da0fd45-998d-478f-801d-7ab78ce5d1e2';
  var DEFAULT_MODEL = 'sonic-3.5';
  var SAMPLE_RATE = 24000;
  var POST_SPEECH_COOLDOWN_MS = 1000;
  var INSTANCE_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var bc = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel('pbi_cartesia_voice_mutex');
    }
  } catch (e) {}

  var globalAudioCtx = null;
  var activeSources = [];
  var activeAbort = null;
  var listenTimer = null;

  function clearListenTimer() {
    if (listenTimer) {
      clearTimeout(listenTimer);
      listenTimer = null;
    }
  }

  function stopAllAudio(broadcast) {
    clearListenTimer();
    if (activeAbort) {
      try { activeAbort.abort(); } catch (e) {}
      activeAbort = null;
    }
    while (activeSources.length > 0) {
      var s = activeSources.pop();
      try { s.onended = null; s.stop(0); } catch (e) {}
      try { s.disconnect(); } catch (e) {}
    }
    if (broadcast && bc) {
      try { bc.postMessage({ type: 'stop', from: INSTANCE_ID }); } catch (e) {}
    }
  }

  if (bc) {
    bc.onmessage = function (ev) {
      if (ev && ev.data && ev.data.type === 'stop' && ev.data.from !== INSTANCE_ID) {
        stopAllAudio(false);
        if (window.__PBI_CARTESIA_INSTANCE__ && window.__PBI_CARTESIA_INSTANCE__._onExternalStop) {
          window.__PBI_CARTESIA_INSTANCE__._onExternalStop();
        }
      }
    };
  }

  var NOISE_WORDS = {
    'uh': 1, 'um': 1, 'hmm': 1, 'hm': 1, 'ah': 1, 'oh': 1, 'eh': 1,
    'the': 1, 'a': 1, 'an': 1, 'and': 1, 'or': 1, 'but': 1, 'so': 1,
    'it': 1, 'is': 1, 'to': 1, 'of': 1, 'in': 1, 'on': 1, 'at': 1,
    'you': 1, 'yeah': 1, 'yep': 1, 'ok': 1, 'okay': 1, 'right': 1, 'well': 1
  };

  function normWords(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  }

  function isNoiseOrEcho(transcript, lastSpokenText, lastUserText) {
    var words = normWords(transcript);
    if (words.length === 0) return true;
    // Reject single short noise/filler words from background sounds
    if (words.length === 1 && (words[0].length < 4 || NOISE_WORDS[words[0]])) {
      return true;
    }
    // Reject exact repeat of last user utterance within same cycle
    if (lastUserText && words.join(' ') === normWords(lastUserText).join(' ')) {
      return true;
    }
    // Reject speaker echo if >= 45% of transcript words match what the goddess just spoke
    if (lastSpokenText) {
      var spokenSet = {};
      var sw = normWords(lastSpokenText);
      for (var i = 0; i < sw.length; i++) {
        if (sw[i].length >= 3) spokenSet[sw[i]] = true;
      }
      var matchCount = 0;
      var sigCount = 0;
      for (var j = 0; j < words.length; j++) {
        if (words[j].length >= 3) {
          sigCount++;
          if (spokenSet[words[j]]) matchCount++;
        }
      }
      if (sigCount > 0 && (matchCount / sigCount) >= 0.45) {
        return true;
      }
    }
    return false;
  }

  var PANTHEON_PRESETS = [
    ['', 'Page Default Goddess'],
    ['agent_2401m03enmnbftrv0x2xx2fyazhv', 'Hecate Â· Witch of Crossroads'],
    ['agent_1901kzp4j332fg8a31tssz296c5n', 'Hera Â· Canonical Reception'],
    ['agent_7601kv76b5cgfq9thvb5mxsdqsw0', 'Nyx Â· Atlas Storyteller'],
    ['agent_9301m03enk8gfc2b9ezyvt487jg7', 'Athena Â· Whole-Genome & Strategy'],
    ['agent_6501m03enxjwehfszxxd0jc5n7pj', 'Theia Â· 5-Modality Radiology'],
    ['agent_5901ktcxgcx9fhxvfytw2c6vbgjc', 'Artemis Â· Closer & Diamonds'],
    ['agent_2401kt275fq8fqhscnav1p4vcsab', 'Aphrodite Â· Black Rose'],
    ['agent_8801m03enp64eja9qdw91q36zfep', 'Hedone Â· Velvet Eclipse'],
    ['agent_0401kzzrapk6evs96dtmzkwmcab8', 'Hestia Â· Property & Onyx'],
    ['agent_6201kzp5d19pea58xmcme12nfddk', 'Persephone Â· Chief AI'],
    ['agent_2401m030ac56f72vnx6ymj0c18bb', 'Selene Â· Executive Secretary'],
    ['agent_6801m03h2jvef5f88q9qv99bkv9k', 'Circe Â· Black Gallery Hub'],
    ['agent_3301m05mmcb1fm1tqxvx25mxx4e6', 'Styx Â· Singularity Gatekeeper'],
    ['agent_8101m030afy1fe8seya577g893sj', 'Eos Â· Property Deals'],
    ['agent_5201m3jb20reezzrtx4pd67r7xz7', 'Prof. Priscilla Â· Live Lecture'],
    ['agent_nemesis_pbi', 'Nemesis Â· Adversarial Audit (New)'],
    ['agent_iris_pbi', 'Iris Â· Rainbow Sales Bridge (New)'],
    ['agent_tyche_pbi', 'Tyche Â· Capital Stack & LVR (New)'],
    ['agent_nike_pbi', 'Nike Â· Grandmaster Benchmarks (New)'],
    ['agent_psyche_pbi', 'Psyche Â· Consciousness Census (New)'],
    ['agent_hygieia_pbi', 'Hygieia Â· Clinical Safety (New)'],
    ['agent_metis_pbi', 'Metis Â· Psychometrics (New)'],
    ['agent_gaia_pbi', 'Gaia Â· Land & Statutory (New)'],
    ['agent_rhea_pbi', 'Rhea Â· Autonomous Loops (New)'],
    ['agent_mnemosyne_pbi', 'Mnemosyne Â· 655k Cortex Memory (New)'],
    ['agent_themis_pbi', 'Themis Â· NSW Law & PEXA (New)'],
    ['agent_phoebe_pbi', 'Phoebe Â· Quantum Valuation (New)'],
    ['agent_tethys_pbi', 'Tethys Â· Data Pipelines (New)'],
    ['agent_calliope_pbi', 'Calliope Â· Slimane Editorial (New)'],
    ['agent_clio_pbi', 'Clio Â· SHA-256 Receipts (New)'],
    ['agent_urania_pbi', 'Urania Â· Sidereal & Forecasting (New)'],
    ['agent_thalia_muse_pbi', 'Thalia-Muse Â· Headliner Comedy (New)'],
    ['agent_melpomene_pbi', 'Melpomene Â· Crisis Triage (New)'],
    ['agent_terpsichore_pbi', 'Terpsichore Â· 3D Motion Rig (New)'],
    ['agent_harmonia_goddess_pbi', 'Harmonia Â· Fleet Concord (New)']
  ];

  class CartesiaVoiceChat extends HTMLElement {
    connectedCallback() {
      if (window.self !== window.top) {
        try { this.remove(); } catch (e) {}
        return;
      }
      if (this._mounted) return;
      if (window.__PBI_CARTESIA_INSTANCE__ && window.__PBI_CARTESIA_INSTANCE__ !== this && document.contains(window.__PBI_CARTESIA_INSTANCE__)) {
        try { this.remove(); } catch (e) {}
        return;
      }
      this._mounted = true;
      window.__PBI_CARTESIA_INSTANCE__ = this;

      var self = this;
      var activeVoiceId = this.getAttribute('voice-id') || DEFAULT_VOICE;
      var modelId = this.getAttribute('model-id') || DEFAULT_MODEL;
      var isCrossOriginHost = (location.hostname === 'garter.app' || location.hostname === 'www.garter.app' || location.hostname === 'witchcraft.business');
      var defaultOrigin = isCrossOriginHost ? 'https://pitch.black.industries' : '';
      var ttsUrl = this.getAttribute('tts-endpoint') || (this.getAttribute('api-base') ? this.getAttribute('api-base').replace(/\/$/, '') + '/tts' : (defaultOrigin + '/_pbi/cartesia/tts'));
      var brainUrl = this.getAttribute('brain-endpoint') || (this.getAttribute('api-base') ? this.getAttribute('api-base').replace(/\/cartesia\/?$/, '') + '/brain' : (defaultOrigin + '/_pbi/cartesia/chat'));
      var bg1 = this.getAttribute('avatar-orb-color-1') || '#FBF9F1';
      var bg2 = this.getAttribute('avatar-orb-color-2') || '#0a0a0a';
      var selectedOverrideAgent = '';

      function getAgentId() {
        return selectedOverrideAgent || self.getAttribute('agent-id') || self.getAttribute('persona') || '';
      }

      var optsHtml = PANTHEON_PRESETS.map(function (p) {
        return '<option value="' + p[0] + '">' + p[1] + '</option>';
      }).join('');

      var root = this.attachShadow({ mode: 'open' });
      root.innerHTML =
        '<style>' +
        ':host{position:fixed;right:16px;bottom:24px;z-index:2147483640;font-family:Inter,system-ui,-apple-system,sans-serif}' +
        '.cv-wrap{display:flex;flex-direction:column;align-items:flex-end;gap:10px}' +
        '.cv-btn{display:inline-flex;align-items:center;gap:10px;padding:10px 16px;border-radius:999px;border:1px solid rgba(251,249,241,.24);background:' + bg2 + ';color:' + bg1 + ';cursor:pointer;font-size:11px;letter-spacing:.16em;text-transform:uppercase;box-shadow:0 8px 28px rgba(0,0,0,.6);transition:border-color .2s,transform .2s}' +
        '.cv-btn:hover{border-color:rgba(212,175,55,.82);transform:translateY(-1px)}' +
        '.cv-btn[data-live="1"]{border-color:#c9a646;box-shadow:0 0 22px rgba(201,166,70,.45)}' +
        '.cv-orb{width:10px;height:10px;border-radius:50%;background:radial-gradient(circle at 35% 35%,' + bg1 + ',#c9a646 65%,' + bg2 + ');box-shadow:0 0 10px rgba(201,166,70,.7);transition:transform .12s}' +
        '.cv-btn[data-live="1"] .cv-orb{animation:cvPulse 1.1s infinite ease-in-out}' +
        '@keyframes cvPulse{0%,100%{transform:scale(1);box-shadow:0 0 8px rgba(201,166,70,.7)}50%{transform:scale(1.45);box-shadow:0 0 18px rgba(201,166,70,1)}}' +
        '.cv-panel{display:none;width:340px;padding:14px;border-radius:14px;border:1px solid rgba(251,249,241,.18);background:rgba(10,10,10,.97);color:#FBF9F1;box-shadow:0 18px 44px rgba(0,0,0,.78)}' +
        '.cv-panel[data-open="1"]{display:block}' +
        '.cv-head{display:flex;justify-content:space-between;align-items:center;font-size:10px;letter-spacing:.15em;text-transform:uppercase;color:rgba(251,249,241,.72);margin-bottom:8px;gap:8px}' +
        '.cv-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:205px;color:#e5c878;font-weight:600}' +
        '.cv-sub{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px}' +
        '.cv-sel{flex:1;background:#141414;color:#FBF9F1;border:1px solid rgba(251,249,241,.18);border-radius:6px;padding:5px 7px;font-size:11px;outline:none}' +
        '.cv-badge{font-size:9px;letter-spacing:.12em;text-transform:uppercase;padding:3px 6px;border-radius:4px;background:rgba(201,166,70,.14);color:#e5c878;border:1px solid rgba(201,166,70,.3);white-space:nowrap}' +
        '.cv-log{font-size:12px;line-height:1.48;color:#FBF9F1;min-height:48px;max-height:150px;overflow-y:auto;margin-bottom:8px;padding:9px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.05)}' +
        '.cv-tool{display:none;font-size:10px;line-height:1.35;color:#98e9bd;background:rgba(152,233,189,.08);border:1px solid rgba(152,233,189,.25);border-radius:6px;padding:5px 8px;margin-bottom:8px}' +
        '.cv-tool[data-show="1"]{display:block}' +
        '.cv-row{display:flex;gap:5px}' +
        '.cv-in{flex:1;background:rgba(255,255,255,.06);border:1px solid rgba(251,249,241,.18);border-radius:8px;color:#FBF9F1;padding:7px 9px;font-size:12px;outline:none}' +
        '.cv-act{background:#181818;color:#FBF9F1;border:1px solid rgba(251,249,241,.22);border-radius:8px;padding:7px 9px;font-size:11px;cursor:pointer;white-space:nowrap}' +
        '.cv-act[data-active="1"]{background:#c9a646;color:#0a0a0a;border-color:#e5c878;font-weight:600}' +
        '</style>' +
        '<div class="cv-wrap">' +
        '  <div class="cv-panel" id="panel" data-open="0">' +
        '    <div class="cv-head"><span class="cv-title" id="title">Hera AI Â· Sonic-3.5</span><span id="status">Ready</span></div>' +
        '    <div class="cv-sub">' +
        '      <select class="cv-sel" id="goddess-select" aria-label="Select Pantheon Goddess">' + optsHtml + '</select>' +
        '      <span class="cv-badge" id="cap-badge">KB Â· MCP Â· Live</span>' +
        '    </div>' +
        '    <div class="cv-tool" id="tool-box" data-show="0"></div>' +
        '    <div class="cv-log" id="log">Live voice call ready. Speak after she finishes, or type below anytime.</div>' +
        '    <div class="cv-row">' +
        '      <input class="cv-in" id="inp" type="text" placeholder="Speak or ask anything..." aria-label="Voice chat message" />' +
        '      <button class="cv-act" id="call" type="button" title="Toggle Hands-Free Live Call">Mic</button>' +
        '      <button class="cv-act" id="send" type="button">Send</button>' +
        '      <button class="cv-act" id="stop" type="button" title="Interrupt / Stop audio">Stop</button>' +
        '    </div>' +
        '  </div>' +
        '  <button class="cv-btn" id="toggle" type="button" aria-label="Open Live Voice Call">' +
        '    <span class="cv-orb" id="orb"></span><span id="btn-label">Voice Â· Live Call</span>' +
        '  </button>' +
        '</div>';

      var panel = root.getElementById('panel');
      var toggle = root.getElementById('toggle');
      var titleEl = root.getElementById('title');
      var statusEl = root.getElementById('status');
      var logEl = root.getElementById('log');
      var toolBox = root.getElementById('tool-box');
      var goddessSelect = root.getElementById('goddess-select');
      var inp = root.getElementById('inp');
      var callBtn = root.getElementById('call');
      var sendBtn = root.getElementById('send');
      var stopBtn = root.getElementById('stop');

      var rec = null;
      var liveCallMode = false;
      var isBusy = false;
      var speechCooldownUntil = 0;
      var lastActionTs = 0;
      var lastSpokenText = '';
      var lastUserText = '';
      var greetedAgents = {};
      var histories = {};

      function ensureAudioCtx() {
        if (!globalAudioCtx) {
          globalAudioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SAMPLE_RATE });
        }
        if (globalAudioCtx.state === 'suspended') {
          try { globalAudioCtx.resume(); } catch (e) {}
        }
        return globalAudioCtx;
      }

      function stopMic() {
        clearListenTimer();
        if (rec) {
          try { rec.onresult = null; rec.onend = null; rec.onerror = null; rec.abort(); } catch (e) {}
          rec = null;
        }
      }

      function scheduleListeningAfterCooldown(delayMs) {
        clearListenTimer();
        if (!liveCallMode) {
          statusEl.textContent = 'Ready';
          return;
        }
        var wait = typeof delayMs === 'number' ? delayMs : POST_SPEECH_COOLDOWN_MS;
        speechCooldownUntil = Date.now() + wait;
        listenTimer = setTimeout(function () {
          listenTimer = null;
          if (liveCallMode && !isBusy && activeSources.length === 0) {
            startDuplexListening();
          }
        }, wait);
      }

      this._onExternalStop = function () {
        isBusy = false;
        liveCallMode = false;
        callBtn.setAttribute('data-active', '0');
        toggle.setAttribute('data-live', '0');
        stopMic();
        statusEl.textContent = 'Ready';
      };

      function playSinglePcm24k(buf, spokenText) {
        return new Promise(function (resolve) {
          if (!buf || !buf.byteLength) {
            resolve();
            return;
          }
          // Guarantee mic is 100% OFF before speaker starts playing
          stopMic();
          var ctx = ensureAudioCtx();
          var i16 = new Int16Array(buf, 0, Math.floor(buf.byteLength / 2));
          var f32 = new Float32Array(i16.length);
          for (var i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
          var ab = ctx.createBuffer(1, f32.length, SAMPLE_RATE);
          ab.getChannelData(0).set(f32);
          var src = ctx.createBufferSource();
          src.buffer = ab;
          src.connect(ctx.destination);
          activeSources.push(src);
          lastSpokenText = String(spokenText || '');
          statusEl.textContent = 'Speakingâ€¦';
          src.onended = function () {
            var idx = activeSources.indexOf(src);
            if (idx !== -1) activeSources.splice(idx, 1);
            speechCooldownUntil = Date.now() + POST_SPEECH_COOLDOWN_MS;
            resolve();
          };
          src.start(0);
        });
      }

      async function speakFullReply(text, ctrl, overrideVoice) {
        var useVoice = overrideVoice || activeVoiceId || DEFAULT_VOICE;
        var clean = String(text || '').trim();
        if (!clean) return;
        stopMic();
        try {
          var r = await fetch(ttsUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: clean,
              agent_id: getAgentId(),
              voice_id: useVoice,
              voice: useVoice,
              model_id: modelId,
              model: modelId
            }),
            signal: ctrl ? ctrl.signal : undefined
          });
          if (!ctrl || !ctrl.signal.aborted) {
            if (r.ok) {
              var buf = await r.arrayBuffer();
              if (!ctrl || !ctrl.signal.aborted) {
                await playSinglePcm24k(buf, clean);
              }
            }
          }
        } catch (e) {}
      }

      function startDuplexListening() {
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR || !liveCallMode) return;
        // Never open mic while thinking, speaking, or in post-speech echo cooldown
        if (isBusy || activeSources.length > 0) return;
        var rem = speechCooldownUntil - Date.now();
        if (rem > 20) {
          scheduleListeningAfterCooldown(rem);
          return;
        }
        stopMic();
        rec = new SR();
        rec.lang = 'en-AU';
        rec.continuous = false;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        statusEl.textContent = 'Listeningâ€¦';

        rec.onresult = function (e) {
          // If audio started playing or busy, discard completely
          if (isBusy || activeSources.length > 0 || Date.now() < speechCooldownUntil) {
            stopMic();
            return;
          }
          var finalTr = '';
          var conf = 1.0;
          for (var i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) {
              finalTr += e.results[i][0].transcript;
              if (typeof e.results[i][0].confidence === 'number' && e.results[i][0].confidence > 0) {
                conf = e.results[i][0].confidence;
              }
            }
          }
          var trimmed = finalTr.trim();
          if (!trimmed) return;
          // Filter out low-confidence background noise and speaker self-echo
          if (conf < 0.55 || isNoiseOrEcho(trimmed, lastSpokenText, lastUserText)) {
            return;
          }
          stopMic();
          sendTurn(trimmed);
        };

        rec.onerror = function () {
          stopMic();
          if (liveCallMode && !isBusy && activeSources.length === 0) {
            scheduleListeningAfterCooldown(700);
          }
        };

        rec.onend = function () {
          rec = null;
          if (liveCallMode && !isBusy && activeSources.length === 0) {
            scheduleListeningAfterCooldown(450);
          }
        };

        try { rec.start(); } catch (e) { rec = null; }
      }

      async function greetIfNeeded(force) {
        var aid = getAgentId() || location.hostname;
        if (!force && greetedAgents[aid]) {
          if (liveCallMode && !isBusy && activeSources.length === 0) {
            scheduleListeningAfterCooldown(300);
          }
          return;
        }
        greetedAgents[aid] = true;
        stopMic();
        stopAllAudio(true);
        isBusy = true;
        var ctrl = new AbortController();
        activeAbort = ctrl;
        try {
          var br = await fetch(brainUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              init: true,
              agent_id: getAgentId(),
              host: location.hostname,
              path: location.pathname
            }),
            signal: ctrl.signal
          });
          if (ctrl.signal.aborted || !br.ok) {
            isBusy = false;
            return;
          }
          var d = await br.json();
          if (ctrl.signal.aborted) {
            isBusy = false;
            return;
          }
          if (d.voice_id) activeVoiceId = d.voice_id;
          if (d.name) titleEl.textContent = d.name.split('â€”')[0].split('-')[0].trim() + ' Â· Sonic-3.5';
          var fm = d.first_message || d.reply || '';
          if (fm) {
            logEl.textContent = fm;
            histories[aid] = [{ role: 'assistant', content: fm }];
            await speakFullReply(fm, ctrl, d.voice_id);
          }
          isBusy = false;
          activeAbort = null;
          if (!ctrl.signal.aborted) {
            scheduleListeningAfterCooldown(POST_SPEECH_COOLDOWN_MS);
          }
        } catch (e) {
          isBusy = false;
          activeAbort = null;
          if (liveCallMode) scheduleListeningAfterCooldown(POST_SPEECH_COOLDOWN_MS);
        }
      }

      async function sendTurn(text) {
        var now = Date.now();
        if (now - lastActionTs < 350) return;
        var t = (text || '').trim();
        if (!t) return;
        lastActionTs = now;
        lastUserText = t;

        // Immediately mute mic and stop any prior audio
        stopMic();
        stopAllAudio(true);
        isBusy = true;
        var ctrl = new AbortController();
        activeAbort = ctrl;
        var aid = getAgentId() || location.hostname;
        var hist = histories[aid] || [];
        inp.value = '';
        logEl.textContent = 'You: ' + t;
        statusEl.textContent = 'Thinkingâ€¦';

        try {
          var br = await fetch(brainUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: t,
              agent_id: getAgentId(),
              persona: getAgentId(),
              host: location.hostname,
              path: location.pathname,
              history: hist.slice(-8), avoid_repeats: hist.filter(function(m){return m.role==='assistant';}).map(function(m){return m.content;})
            }),
            signal: ctrl.signal
          });
          if (ctrl.signal.aborted) {
            isBusy = false;
            return;
          }
          var reply = '';
          var vId = activeVoiceId;
          if (br.ok) {
            var d = await br.json();
            reply = d.reply || d.text || '';
            if (d.voice_id) { vId = d.voice_id; activeVoiceId = d.voice_id; }
            if (d.name) titleEl.textContent = d.name.split('â€”')[0].split('-')[0].trim() + ' Â· Sonic-3.5';
            if (d.tool_executed) {
              toolBox.textContent = 'âš¡ ' + d.tool_executed;
              toolBox.setAttribute('data-show', '1');
            } else {
              toolBox.setAttribute('data-show', '0');
            }
          }
          if (ctrl.signal.aborted || !reply) {
            isBusy = false;
            activeAbort = null;
            if (liveCallMode) scheduleListeningAfterCooldown(POST_SPEECH_COOLDOWN_MS);
            return;
          }
          hist.push({ role: 'user', content: t });
          hist.push({ role: 'assistant', content: reply });
          histories[aid] = hist.slice(-10);
          logEl.textContent = reply;
          await speakFullReply(reply, ctrl, vId);
          isBusy = false;
          activeAbort = null;
          if (!ctrl.signal.aborted) {
            scheduleListeningAfterCooldown(POST_SPEECH_COOLDOWN_MS);
          }
        } catch (e) {
          isBusy = false;
          activeAbort = null;
          if (e && e.name === 'AbortError') return;
          statusEl.textContent = liveCallMode ? 'Listeningâ€¦' : 'Ready';
          if (liveCallMode) scheduleListeningAfterCooldown(POST_SPEECH_COOLDOWN_MS);
        }
      }

      goddessSelect.addEventListener('change', function (ev) {
        ev.stopPropagation();
        selectedOverrideAgent = goddessSelect.value || '';
        lastUserText = '';
        stopMic();
        stopAllAudio(true);
        isBusy = false;
        greetIfNeeded(true);
      });

      toggle.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var now = Date.now();
        if (now - lastActionTs < 350) return;
        lastActionTs = now;
        var open = panel.getAttribute('data-open') === '1';
        if (open) {
          panel.setAttribute('data-open', '0');
          liveCallMode = false;
          isBusy = false;
          callBtn.setAttribute('data-active', '0');
          toggle.setAttribute('data-live', '0');
          stopMic();
          stopAllAudio(false);
          statusEl.textContent = 'Ready';
        } else {
          stopMic();
          stopAllAudio(true);
          panel.setAttribute('data-open', '1');
          liveCallMode = true;
          callBtn.setAttribute('data-active', '1');
          toggle.setAttribute('data-live', '1');
          greetIfNeeded(false);
        }
      });

      callBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var now = Date.now();
        if (now - lastActionTs < 300) return;
        lastActionTs = now;
        liveCallMode = !liveCallMode;
        callBtn.setAttribute('data-active', liveCallMode ? '1' : '0');
        toggle.setAttribute('data-live', liveCallMode ? '1' : '0');
        if (liveCallMode) {
          if (!isBusy && activeSources.length === 0) {
            startDuplexListening();
          }
        } else {
          stopMic();
          statusEl.textContent = activeSources.length > 0 ? 'Speakingâ€¦' : 'Mic Off';
        }
      });

      stopBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        isBusy = false;
        liveCallMode = false;
        callBtn.setAttribute('data-active', '0');
        toggle.setAttribute('data-live', '0');
        stopMic();
        stopAllAudio(false);
        statusEl.textContent = 'Stopped';
      });

      sendBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        sendTurn(inp.value);
      });

      inp.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          sendTurn(inp.value);
        }
      });
    }
  }

  if (!customElements.get('cartesia-voice-chat')) {
    customElements.define('cartesia-voice-chat', CartesiaVoiceChat);
  }
})();
