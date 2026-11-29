// Klangschale per Web Audio – keine Audiodatei nötig.
//
// Browser erlauben Ton erst nach einer Berührung. unlock() wird deshalb bei
// jedem Button-Klick aufgerufen; der spätere Gong am Timer-Ende funktioniert
// dann ohne weitere Berührung.

let ctx = null;
let keepAlive = null;

export function unlock() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      // iOS: Ton auch bei stummgeschaltetem Klingelschalter abspielen.
      if (navigator.audioSession) {
        try {
          navigator.audioSession.type = 'playback';
        } catch (_) {}
      }
    }
    if (ctx.state !== 'running') ctx.resume();
  } catch (_) {}
}

export function isUnlocked() {
  return !!ctx && ctx.state === 'running';
}

// Hält die Audioausgabe während des Timers wach, damit der Gong sicher kommt.
export function hold() {
  if (!ctx || keepAlive) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    keepAlive = osc;
  } catch (_) {}
}

export function release() {
  if (!keepAlive) return;
  try {
    keepAlive.stop();
  } catch (_) {}
  keepAlive = null;
}

function strike(at, volume) {
  const base = 196; // G3
  const partials = [
    [1, 1.0, 5.5],
    [2.76, 0.5, 3.6],
    [5.4, 0.22, 2.2],
    [8.93, 0.1, 1.2],
  ];
  for (const [ratio, level, decay] of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = base * ratio;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume * level, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + decay + 0.1);
  }
}

// Leiser einzelner Schlag zum Start.
export function chime() {
  if (!isUnlocked()) return;
  strike(ctx.currentTime + 0.02, 0.18);
}

// Drei kräftige Schläge zum Ende.
export function gong() {
  if (navigator.vibrate) {
    try {
      navigator.vibrate([400, 250, 400, 250, 800]);
    } catch (_) {}
  }
  if (!ctx) return;
  const ring = () => {
    const t = ctx.currentTime + 0.05;
    strike(t, 0.5);
    strike(t + 2.4, 0.5);
    strike(t + 4.8, 0.5);
  };
  if (ctx.state === 'running') ring();
  else ctx.resume().then(ring).catch(() => {});
}
