// Synchronisation zwischen den beiden Geräten.
//
// Jedes Gerät veröffentlicht nur seinen eigenen kleinen Zustand und liest den
// des anderen. Zwei austauschbare Transportwege:
//   - MQTT über einen öffentlichen Broker (Standard, kein Account nötig)
//   - Firebase Realtime Database über REST + Server-Sent Events (wenn
//     firebaseUrl in config.js gesetzt ist)
//
// Gemeinsame Schnittstelle:
//   const sync = await openSync({ room, me, brokerIndex, onPeer, onStatus })
//   sync.publish(state)   // eigenen Zustand veröffentlichen
//   sync.close()
//   sync.brokerIndex      // gewählter Broker (nur MQTT relevant)

export const BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

const TOPIC_PREFIX = '36love/v1';

export function syncMode() {
  return firebaseUrl() ? 'firebase' : 'mqtt';
}

function firebaseUrl() {
  const url = (window.APP_CONFIG && window.APP_CONFIG.firebaseUrl) || '';
  return url.trim().replace(/\/+$/, '').replace(/\.json$/, '');
}

export function openSync(options) {
  return syncMode() === 'firebase' ? openFirebase(options) : openMqtt(options);
}

// ---------------------------------------------------------------- MQTT

let mqttLoading;
function loadMqtt() {
  if (window.mqtt) return Promise.resolve(window.mqtt);
  if (!mqttLoading) {
    mqttLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/mqtt.min.js';
      s.onload = () => resolve(window.mqtt);
      s.onerror = () => {
        mqttLoading = null;
        reject(new Error('mqtt.min.js konnte nicht geladen werden'));
      };
      document.head.appendChild(s);
    });
  }
  return mqttLoading;
}

function connectBroker(mqtt, url, me, timeoutMs, will) {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(url, {
      clientId: `36l_${me}_${Math.random().toString(36).slice(2, 8)}`,
      clean: true,
      keepalive: 10, // ein Abbruch soll schnell auffallen
      connectTimeout: timeoutMs,
      reconnectPeriod: 0, // erst nach erfolgreichem ersten Verbinden einschalten
      will,
    });
    const fail = (err) => {
      clearTimeout(timer);
      client.end(true);
      reject(err instanceof Error ? err : new Error('Broker nicht erreichbar'));
    };
    const timer = setTimeout(() => fail(new Error('Zeitüberschreitung')), timeoutMs + 500);
    client.once('error', fail);
    client.once('close', fail);
    client.once('connect', () => {
      clearTimeout(timer);
      client.removeListener('error', fail);
      client.removeListener('close', fail);
      resolve(client);
    });
  });
}

async function openMqtt({ room, me, brokerIndex, onPeer, onStatus }) {
  const mqtt = await loadMqtt();

  // Wer den Raum eröffnet, nimmt den ersten erreichbaren Broker; der Index
  // steckt im Raumcode, damit das zweite Gerät denselben Broker benutzt.
  const base = `${TOPIC_PREFIX}/${room}`;
  const myTopic = `${base}/${me}`;
  // Letzter Wille: reißt die Verbindung ohne Abmeldung ab (Tab geschlossen,
  // Netz weg), teilt der Broker dem Gegenüber mit, dass dieses Gerät fort ist.
  const will = {
    topic: myTopic,
    payload: JSON.stringify({ v: 1, will: true, away: true }),
    qos: 1,
    retain: true,
  };

  const candidates = brokerIndex == null ? BROKERS.map((_, i) => i) : [brokerIndex];
  let client = null;
  let chosen = -1;
  // Ein fest vorgegebener Broker wird beharrlicher versucht als bei freier Wahl.
  const attempts = brokerIndex == null ? 1 : 3;
  outer: for (let round = 0; round < attempts; round++) {
    for (const i of candidates) {
      try {
        client = await connectBroker(mqtt, BROKERS[i], me, 7000, will);
        chosen = i;
        break outer;
      } catch (_) {
        /* nächsten Broker versuchen */
      }
    }
  }
  if (!client) throw new Error('Kein Broker erreichbar');

  let last = null;
  let closed = false;

  const send = () => {
    if (last && client.connected) {
      client.publish(myTopic, JSON.stringify(last), { qos: 1, retain: true });
    }
  };
  const onConnect = () => {
    client.subscribe(`${base}/+`, { qos: 1 });
    send();
    onStatus('online');
  };

  client.options.reconnectPeriod = 2000;
  client.on('connect', onConnect);
  client.on('close', () => {
    if (!closed) onStatus('offline');
  });
  client.on('error', () => {});
  client.on('message', (topic, payload) => {
    const id = topic.slice(base.length + 1);
    if (!id || id === me) return;
    let data;
    try {
      data = JSON.parse(payload.toString());
    } catch (_) {
      return;
    }
    if (data && typeof data === 'object') onPeer(id, data);
  });
  onConnect();

  return {
    brokerIndex: chosen,
    publish(state) {
      last = state;
      send();
    },
    close() {
      closed = true;
      // Nicht hart trennen: eine eben gesendete Abmeldung soll noch ankommen.
      client.end(false);
    },
  };
}

// ---------------------------------------------------------------- Firebase

async function openFirebase({ room, me, onPeer, onStatus }) {
  const roomUrl = `${firebaseUrl()}/rooms36/${room}`;
  let last = null;
  let closed = false;
  let cache = {};
  let retryTimer = null;

  const send = async () => {
    if (!last || closed) return;
    const body = JSON.stringify(last);
    try {
      // keepalive: die Abmeldung beim Schließen des Tabs wird noch zugestellt.
      const res = await fetch(`${roomUrl}/${me}.json`, { method: 'PUT', body, keepalive: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (_) {
      // Später erneut versuchen, sofern inzwischen nichts Neueres ansteht.
      clearTimeout(retryTimer);
      retryTimer = setTimeout(send, 2500);
    }
  };

  const emit = (before) => {
    for (const [id, data] of Object.entries(cache)) {
      if (id === me || !data || typeof data !== 'object') continue;
      if (JSON.stringify(before[id]) !== JSON.stringify(data)) onPeer(id, data);
    }
  };

  // Firebase meldet Änderungen als { path, data } relativ zum Raum.
  const apply = (event, isPatch) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch (_) {
      return;
    }
    if (!msg) return;
    const before = JSON.parse(JSON.stringify(cache));
    const parts = String(msg.path || '/').split('/').filter(Boolean);
    if (parts.length === 0) {
      cache = isPatch ? { ...cache, ...(msg.data || {}) } : msg.data || {};
    } else {
      let node = cache;
      for (const key of parts.slice(0, -1)) {
        if (!node[key] || typeof node[key] !== 'object') node[key] = {};
        node = node[key];
      }
      const leaf = parts[parts.length - 1];
      if (isPatch && node[leaf] && typeof node[leaf] === 'object') {
        node[leaf] = { ...node[leaf], ...(msg.data || {}) };
      } else if (msg.data === null) {
        delete node[leaf];
      } else {
        node[leaf] = msg.data;
      }
    }
    emit(before);
  };

  const source = new EventSource(`${roomUrl}.json`);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Zeitüberschreitung')), 10000);
    source.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    source.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Firebase nicht erreichbar'));
    }, { once: true });
  }).catch((err) => {
    source.close();
    throw err;
  });

  source.addEventListener('put', (e) => apply(e, false));
  source.addEventListener('patch', (e) => apply(e, true));
  source.addEventListener('open', () => {
    send();
    onStatus('online');
  });
  source.addEventListener('error', () => {
    if (!closed) onStatus('offline'); // EventSource verbindet sich selbst neu
  });
  // Zugriff verweigert oder entzogen: Regeln der Datenbank prüfen.
  const denied = () => {
    if (!closed) onStatus('denied');
  };
  source.addEventListener('cancel', denied);
  source.addEventListener('auth_revoked', denied);
  onStatus('online');

  return {
    brokerIndex: 0,
    publish(state) {
      last = state;
      send();
    },
    close() {
      closed = true;
      clearTimeout(retryTimer);
      source.close();
    },
  };
}
