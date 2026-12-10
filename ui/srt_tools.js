// BiazziTech Studio — ferramentas SRT (legenda): formatar, analisar,
// validar, deslocar por clipe e montar a partir de camadas de texto.
// Puro e leve: sem dependência; usado pelo Editor de Vídeo e pelo
// Editor de Texto (abrir/editar/salvar .srt).
(function () {
  'use strict';

  function pad(n, w) { return String(n).padStart(w, '0'); }

  function formatSrtTime(sec) {
    var ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
    var h = Math.floor(ms / 3600000); ms -= h * 3600000;
    var m = Math.floor(ms / 60000); ms -= m * 60000;
    var s = Math.floor(ms / 1000); ms -= s * 1000;
    return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(s, 2) + ',' + pad(ms, 3);
  }

  var TIME_RE = /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})$/;
  function parseSrtTime(txt) {
    var m = TIME_RE.exec(String(txt || '').trim());
    if (!m) return null;
    var min = Number(m[2]), sec = Number(m[3]);
    if (min > 59 || sec > 59) return null;
    return Number(m[1]) * 3600 + min * 60 + sec +
      Number((m[4] + '000').slice(0, 3)) / 1000;
  }

  // Analisa o .srt preservando numeração e timestamps como escritos.
  // Retorna { cues: [{index,start,end,text,startRaw,endRaw}], errors: [{line,message}] }.
  function parseSrt(text) {
    var cues = [], errors = [];
    var src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var lines = src.split(/\r\n|\r|\n/);
    var i = 0;
    while (i < lines.length) {
      while (i < lines.length && lines[i].trim() === '') i++;
      if (i >= lines.length) break;
      var startLine = i + 1;
      var index = null;
      if (/^\d+$/.test(lines[i].trim())) { index = Number(lines[i].trim()); i++; }
      if (i >= lines.length || lines[i].indexOf('-->') < 0) {
        errors.push({ line: startLine, message: 'Esperada a linha de tempo "HH:MM:SS,mmm --> HH:MM:SS,mmm".' });
        // pula até a próxima linha em branco para não cascatear erros
        while (i < lines.length && lines[i].trim() !== '') i++;
        continue;
      }
      var parts = lines[i].split('-->');
      var startRaw = (parts[0] || '').trim();
      var endRaw = (parts[1] || '').trim().split(/\s+/)[0] || '';
      var start = parseSrtTime(startRaw);
      var end = parseSrtTime(endRaw);
      if (start == null || end == null) {
        errors.push({ line: i + 1, message: 'Timestamp inválido: "' + lines[i].trim() + '".' });
      } else if (end <= start) {
        errors.push({ line: i + 1, message: 'Fim deve ser depois do início (' + startRaw + ' --> ' + endRaw + ').' });
      }
      i++;
      var textLines = [];
      while (i < lines.length && lines[i].trim() !== '') { textLines.push(lines[i]); i++; }
      if (!textLines.length) {
        errors.push({ line: startLine, message: 'Legenda sem texto.' });
      }
      cues.push({
        index: index, start: start, end: end,
        startRaw: startRaw, endRaw: endRaw,
        text: textLines.join('\n'),
      });
    }
    if (!cues.length && !errors.length) {
      errors.push({ line: 1, message: 'Nenhuma legenda encontrada no arquivo.' });
    }
    // ordem cronológica é aviso de sintaxe para salvar sem dessincronizar
    for (var k = 1; k < cues.length; k++) {
      if (cues[k].start != null && cues[k - 1].start != null &&
          cues[k].start < cues[k - 1].start) {
        errors.push({ line: 0, message: 'Legenda ' + (cues[k].index || k + 1) +
          ' começa antes da anterior; reordene antes de salvar.' });
      }
    }
    return { cues: cues, errors: errors };
  }

  function validateSrt(text) {
    var r = parseSrt(text);
    return { ok: r.errors.length === 0, cues: r.cues, errors: r.errors };
  }

  // Monta o .srt ordenado e renumerado. Cue: {start,end,text} em segundos.
  function buildSrt(cues) {
    var list = (cues || [])
      .filter(function (c) { return c && String(c.text || '').trim() !== ''; })
      .map(function (c) {
        var start = Math.max(0, Number(c.start) || 0);
        var end = Math.max(start + 0.04, Number(c.end) || 0);
        return { start: start, end: end, text: String(c.text).trim() };
      })
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    return list.map(function (c, idx) {
      return (idx + 1) + '\n' + formatSrtTime(c.start) + ' --> ' +
        formatSrtTime(c.end) + '\n' + c.text + '\n';
    }).join('\n');
  }

  // Desloca cues transcritos de um clipe pelo ponto dele na timeline.
  // clip: {startFrame, inSec}; o tempo 0 da transcrição é o início do
  // trecho ouvido (inSec), que cai em (startFrame-1)/fps na timeline.
  function offsetCuesForClip(cues, clip, fps) {
    var rate = Math.max(1, Number(fps) || 12);
    var offset = Math.max(0, ((Number(clip && clip.startFrame) || 1) - 1) / rate);
    return (cues || []).map(function (c) {
      return {
        start: Math.max(0, (Number(c.start) || 0) + offset),
        end: Math.max(0, (Number(c.end) || 0) + offset),
        text: String(c.text || '').trim(),
      };
    }).filter(function (c) { return c.text !== ''; });
  }

  // Fallback sem reconhecimento: camadas de texto/legenda da timeline.
  // Cada camada vira uma legenda do primeiro ao último keyframe (ou até
  // o fim do projeto, se só houver um keyframe).
  function cuesFromTextLayers(layers, fps, totalFrames) {
    var rate = Math.max(1, Number(fps) || 12);
    var total = Math.max(1, Number(totalFrames) || 1);
    var cues = [];
    (layers || []).forEach(function (l) {
      if (!l || !l.textData) return;
      var text = String(l.textData.text || '').trim();
      if (!text) return;
      var frames = Object.keys(l.keyframes || {})
        .map(Number).filter(function (n) { return isFinite(n) && n >= 1; })
        .sort(function (a, b) { return a - b; });
      var first = frames.length ? frames[0] : 1;
      var last = frames.length > 1 ? frames[frames.length - 1] : total;
      if (last <= first) last = Math.min(total, first + rate);
      cues.push({
        start: (first - 1) / rate,
        end: Math.max((first - 1) / rate + 0.04, last / rate),
        text: text,
      });
    });
    return cues.sort(function (a, b) { return a.start - b.start; });
  }

  var api = {
    formatSrtTime: formatSrtTime,
    parseSrtTime: parseSrtTime,
    parseSrt: parseSrt,
    validateSrt: validateSrt,
    buildSrt: buildSrt,
    offsetCuesForClip: offsetCuesForClip,
    cuesFromTextLayers: cuesFromTextLayers,
  };
  if (typeof window !== 'undefined') window.BtSrt = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
