const express = require('express');
const app = express();
app.use(express.json());

// ─── KONFIGURACJA ────────────────────────────────────────────────────────────
// Ustaw te zmienne w Vercel Dashboard → Settings → Environment Variables

const VERIFY_TOKEN      = process.env.VERIFY_TOKEN;        // dowolne słowo, np. "mojsekret123"
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;   // z Meta Developer App
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;   // z console.anthropic.com

// Głos marki – jak Claude ma pisać do klientów
const BRAND_VOICE = process.env.BRAND_VOICE ||
  'Jesteś pomocnym asystentem firmy. Piszesz po polsku, krótko i przyjaźnie. ' +
  'Odpowiadasz na pytania klientów. Jeśli nie znasz odpowiedzi – zaproponuj kontakt.';

// ─── SŁOWA KLUCZOWE → AUTOMATYCZNA ODPOWIEDŹ (bez Claude) ───────────────────
// Format: 'słowo kluczowe': 'treść wiadomości do wysłania'
// Możesz dodać tyle ile chcesz

const KEYWORD_TRIGGERS = {
  'L4':         'Cześć! 👋 Tu jest link do kalkulatora L4: https://TWOJ-LINK.pl/kalkulator-l4',
  'kalkulator': 'Cześć! 👋 Tu jest link do kalkulatora: https://TWOJ-LINK.pl/kalkulator-l4',
  'cena':       'Cześć! Napisz do nas na info@firma.pl lub sprawdź cennik: https://TWOJ-LINK.pl/cennik',
  // dodaj kolejne wpisy w tym samym formacie
};

// ─── WERYFIKACJA WEBHOOKU (Meta wysyła to przy pierwszym połączeniu) ─────────
app.get('/webhook', (req, res) => {
  const mode      = req.query['hub.mode'];
  const token     = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('Webhook zweryfikowany OK');
    res.status(200).send(challenge);
  } else {
    console.error('Błąd weryfikacji – sprawdź VERIFY_TOKEN');
    res.sendStatus(403);
  }
});

// ─── ODBIERANIE ZDARZEŃ OD META ──────────────────────────────────────────────
app.post('/webhook', async (req, res) => {
  res.sendStatus(200); // Meta wymaga odpowiedzi w ciągu 20s – od razu OK

  const body = req.body;
  if (body.object !== 'page') return;

  for (const entry of body.entry || []) {

    // KOMENTARZE pod postami
    for (const change of entry.changes || []) {
      if (change.field === 'feed' && change.value?.item === 'comment') {
        await handleComment(change.value);
      }
    }

    // WIADOMOŚCI PRYWATNE (DM)
    for (const event of entry.messaging || []) {
      if (event.message && !event.message.is_echo) {
        await handleMessage(event);
      }
    }
  }
});

// ─── OBSŁUGA KOMENTARZA ──────────────────────────────────────────────────────
async function handleComment(comment) {
  const text     = (comment.message || '').toLowerCase();
  const senderId = comment.from?.id;
  if (!senderId) return;

  // Sprawdź czy komentarz zawiera słowo kluczowe
  for (const [keyword, reply] of Object.entries(KEYWORD_TRIGGERS)) {
    if (text.includes(keyword.toLowerCase())) {
      console.log(`Komentarz z kluczem "${keyword}" od ${senderId}`);
      await sendDM(senderId, reply);
      return;
    }
  }
  // Jeśli brak słowa kluczowego – komentarz ignorujemy (możesz to zmienić)
}

// ─── OBSŁUGA WIADOMOŚCI PRYWATNEJ ───────────────────────────────────────────
async function handleMessage(event) {
  const senderId = event.sender.id;
  const text     = event.message?.text;
  if (!text) return;

  const textLower = text.toLowerCase();

  // Sprawdź słowa kluczowe
  for (const [keyword, reply] of Object.entries(KEYWORD_TRIGGERS)) {
    if (textLower.includes(keyword.toLowerCase())) {
      console.log(`DM z kluczem "${keyword}" od ${senderId}`);
      await sendDM(senderId, reply);
      return;
    }
  }

  // Brak słowa kluczowego → Claude odpowiada
  console.log(`DM bez klucza od ${senderId}, pytam Claude...`);
  const reply = await askClaude(text);
  await sendDM(senderId, reply);
}

// ─── CLAUDE API ──────────────────────────────────────────────────────────────
async function askClaude(userMessage) {
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model:      'claude-sonnet-4-20250514',
        max_tokens: 500,
        system:     BRAND_VOICE,
        messages:   [{ role: 'user', content: userMessage }]
      })
    });
    const data = await res.json();
    return data.content?.[0]?.text || 'Dziękuję za wiadomość! Odezwę się wkrótce. 🙂';
  } catch (err) {
    console.error('Błąd Claude API:', err);
    return 'Dziękuję za wiadomość! Odezwę się wkrótce. 🙂';
  }
}

// ─── WYSYŁANIE DM PRZEZ GRAPH API ────────────────────────────────────────────
async function sendDM(recipientId, text) {
  try {
    const res = await fetch(
      `https://graph.facebook.com/v19.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: recipientId },
          message:   { text }
        })
      }
    );
    const data = await res.json();
    if (data.error) console.error('Błąd wysyłania DM:', data.error);
    else console.log('DM wysłane OK do', recipientId);
  } catch (err) {
    console.error('Błąd sendDM:', err);
  }
}

// ─── START ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Webhook działa na porcie ${PORT}`));
