import { apiFetch } from '../csrf-client';

export type LangCode = 'hi' | 'bn';

export const PHRASE_TOPICS = [
  'Greetings & Etiquette',
  'Travel & Metro',
  'Dining & Tea',
  'Shopping & UPI',
  'Work & Tech',
  'Home & Family',
] as const;

export type PhraseTopic = (typeof PHRASE_TOPICS)[number];

export interface PhraseItem {
  id: string;
  lang: LangCode;
  topic: PhraseTopic;
  native: string;
  translit: string;
  english: string;
  note: string;
}

export interface LanguageFlashcard {
  id: string;
  languageCode: LangCode;
  topic: string;
  frontText: string;
  backText: string;
  phonetic: string;
  exampleSentence: string;
  leitnerBox: 1 | 2 | 3 | 4 | 5;
  nextReviewDate: string; // YYYY-MM-DD
  reviewCount: number;
  correctStreak: number;
  status: 'learning' | 'mastered' | 'suspended';
  archived?: boolean;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LanguageChatMsg {
  role: 'user' | 'tutor';
  text: string;
  mode?: 'conversation' | 'correction';
  createdAt?: string;
}

export interface LanguageCompanionState {
  language: LangCode;
  showTransliteration: boolean;
  tutorMode: 'conversation' | 'correction';
  studyDates: string[]; // YYYY-MM-DD unique sorted
  flashcards: LanguageFlashcard[];
  history: Record<LangCode, LanguageChatMsg[]>;
}

export const DEFAULT_LANGUAGE_STATE: LanguageCompanionState = {
  language: 'hi',
  showTransliteration: true,
  tutorMode: 'correction',
  studyDates: [],
  flashcards: [],
  history: { hi: [], bn: [] },
};

export const LEITNER_BOX_DAYS: Record<1 | 2 | 3 | 4 | 5, number> = {
  1: 1,
  2: 3,
  3: 7,
  4: 14,
  5: 30,
};

export const LANGUAGE_PHRASEBOOK: Record<LangCode, PhraseItem[]> = {
  hi: [
    // Greetings & Etiquette
    { id: 'hi-g1', lang: 'hi', topic: 'Greetings & Etiquette', native: 'नमस्ते, आप कैसे हैं?', translit: 'Namaste, aap kaise hain?', english: 'Hello, how are you?', note: 'Polite form using "aap"' },
    { id: 'hi-g2', lang: 'hi', topic: 'Greetings & Etiquette', native: 'आपसे मिलकर बहुत ख़ुशी हुई।', translit: 'Aapse milkar bahut khushi hui.', english: 'Very pleased to meet you.', note: 'Warm formal greeting' },
    { id: 'hi-g3', lang: 'hi', topic: 'Greetings & Etiquette', native: 'माफ़ कीजिए, क्या आप एक मिनट रुक सकते हैं?', translit: 'Maaf kijiye, kya aap ek minute ruk sakte hain?', english: 'Excuse me, could you wait a minute?', note: 'Polite request' },
    { id: 'hi-g4', lang: 'hi', topic: 'Greetings & Etiquette', native: 'आपकी मदद के लिए बहुत-बहुत धन्यवाद।', translit: 'Aapki madad ke liye bahut-bahut dhanyavaad.', english: 'Thank you very much for your help.', note: 'Formal gratitude' },
    // Travel & Metro
    { id: 'hi-t1', lang: 'hi', topic: 'Travel & Metro', native: 'यहाँ से सबसे नज़दीकी मेट्रो स्टेशन कहाँ है?', translit: 'Yahan se sabse nazdeeki metro station kahan hai?', english: 'Where is the nearest metro station?', note: 'Useful across Delhi/Bengaluru/Mumbai' },
    { id: 'hi-t2', lang: 'hi', topic: 'Travel & Metro', native: 'भैया, एयरपोर्ट जाने के लिए कितना समय लगेगा?', translit: 'Bhaiya, airport jaane ke liye kitna samay lagega?', english: 'How long will it take to reach the airport?', note: 'Everyday cab/auto question' },
    { id: 'hi-t3', lang: 'hi', topic: 'Travel & Metro', native: 'कृपया आगे वाले मोड़ पर दाएँ मुड़ जाइए।', translit: 'Kripya aage waale mod par daayein mud jaaiye.', english: 'Please turn right at the next turn.', note: 'daayein = right, baayein = left' },
    { id: 'hi-t4', lang: 'hi', topic: 'Travel & Metro', native: 'मेरी ट्रेन किस प्लेटफ़ॉर्म पर आएगी?', translit: 'Meri train kis platform par aayegi?', english: 'Which platform will my train arrive on?', note: 'Railway station phrase' },
    // Dining & Tea
    { id: 'hi-d1', lang: 'hi', topic: 'Dining & Tea', native: 'दो अदरक वाली चाय, कम चीनी के साथ दीजिए।', translit: 'Do adrak waali chai, kam cheeni ke saath dijiye.', english: 'Two ginger teas with less sugar, please.', note: 'Classic tapri / cafe order' },
    { id: 'hi-d2', lang: 'hi', topic: 'Dining & Tea', native: 'क्या इसमें प्याज़ या लहसुन है?', translit: 'Kya ismein pyaaz ya lehsun hai?', english: 'Does this contain onion or garlic?', note: 'Dietary check' },
    { id: 'hi-d3', lang: 'hi', topic: 'Dining & Tea', native: 'खाना बहुत स्वादिष्ट था, थोड़ा कम तीखा रखिएगा।', translit: 'Khaana bahut swaadisht tha, thoda kam teekha rakhiyega.', english: 'The food was delicious; please keep it slightly less spicy.', note: 'teekha = spicy' },
    { id: 'hi-d4', lang: 'hi', topic: 'Dining & Tea', native: 'कृपया एक बोतल सामान्य पानी ले आइए।', translit: 'Kripya ek bottle saamaanya paani le aaiye.', english: 'Please bring a bottle of room-temperature water.', note: 'saamaanya = normal / room temp' },
    // Shopping & UPI
    { id: 'hi-s1', lang: 'hi', topic: 'Shopping & UPI', native: 'बिल कितना हुआ? क्या आप UPI लेते हैं?', translit: 'Bill kitna hua? Kya aap UPI lete hain?', english: 'How much is the bill? Do you accept UPI?', note: 'Everyday checkout phrase' },
    { id: 'hi-s2', lang: 'hi', topic: 'Shopping & UPI', native: 'कृपया थोड़ा सही दाम लगा लीजिए।', translit: 'Kripya thoda sahi daam laga lijiye.', english: 'Please quote a fair price.', note: 'Polite market negotiation' },
    { id: 'hi-s3', lang: 'hi', topic: 'Shopping & UPI', native: 'क्या इसका पक्का बिल / रसीद मिलेगी?', translit: 'Kya iska pakka bill / raseed milegi?', english: 'Will I get an official GST bill / receipt?', note: 'pakka bill = formal invoice' },
    { id: 'hi-s4', lang: 'hi', topic: 'Shopping & UPI', native: 'यह ताज़ा है न? आधा किलो पैक कर दीजिए।', translit: 'Yeh taaza hai na? Aadha kilo pack kar dijiye.', english: 'This is fresh, right? Please pack half a kilo.', note: 'Sabzi mandi staple' },
    // Work & Tech
    { id: 'hi-w1', lang: 'hi', topic: 'Work & Tech', native: 'मुझे यह बात और विस्तार से समझाइए।', translit: 'Mujhe yeh baat aur vistaar se samjhaiye.', english: 'Please explain this point in more detail.', note: 'Meeting clarification' },
    { id: 'hi-w2', lang: 'hi', topic: 'Work & Tech', native: 'मैं शाम पाँच बजे तक अपडेट भेज दूँगा।', translit: 'Main shaam paanch baje tak update bhej doonga.', english: 'I will send the update by 5 PM.', note: 'Use "doongi" for feminine speaker' },
    { id: 'hi-w3', lang: 'hi', topic: 'Work & Tech', native: 'इंटरनेट थोड़ा धीमा चल रहा है, क्या मेरी आवाज़ साफ़ आ रही है?', translit: 'Internet thoda dheema chal raha hai, kya meri aawaaz saaf aa rahi hai?', english: 'The internet is a bit slow; is my voice clear?', note: 'Video call check' },
    { id: 'hi-w4', lang: 'hi', topic: 'Work & Tech', native: 'इस काम की अंतिम तारीख़ क्या है?', translit: 'Is kaam ki antim taarikh kya hai?', english: 'What is the deadline for this task?', note: 'antim taarikh = final date' },
    // Home & Family
    { id: 'hi-h1', lang: 'hi', topic: 'Home & Family', native: 'एसी की सर्विसिंग के लिए कल सुबह ग्यारह बजे आ जाइए।', translit: 'AC ki servicing ke liye kal subah gyaarah baje aa jaaiye.', english: 'Please come tomorrow at 11 AM for AC servicing.', note: 'Scheduling home vendors' },
    { id: 'hi-h2', lang: 'hi', topic: 'Home & Family', native: 'पार्सल मेन गेट के सिक्योरिटी गार्ड के पास रख दीजिए।', translit: 'Parcel main gate ke security guard ke paas rakh dijiye.', english: 'Please leave the parcel with the main gate security guard.', note: 'Delivery instruction' },
    { id: 'hi-h3', lang: 'hi', topic: 'Home & Family', native: 'आज का मौसम बहुत सुहावना है।', translit: 'Aaj ka mausam bahut suhavna hai.', english: 'The weather is very pleasant today.', note: 'Small talk' },
    { id: 'hi-h4', lang: 'hi', topic: 'Home & Family', native: 'घर पहुँचकर मुझे एक मैसेज कर देना।', translit: 'Ghar pahunchkar mujhe ek message kar dena.', english: 'Send me a message once you reach home.', note: 'Informal caring phrase' },
  ],
  bn: [
    // Greetings & Etiquette
    { id: 'bn-g1', lang: 'bn', topic: 'Greetings & Etiquette', native: 'নমস্কার, আপনি কেমন আছেন?', translit: 'Nomoshkar, apni kemon achhen?', english: 'Hello, how are you?', note: 'Polite form using "apni"' },
    { id: 'bn-g2', lang: 'bn', topic: 'Greetings & Etiquette', native: 'আপনার সাথে দেখা হয়ে খুব ভালো লাগলো।', translit: 'Apnar shathe dekha hoye khub bhalo laglo.', english: 'It was lovely meeting you.', note: 'Warm greeting' },
    { id: 'bn-g3', lang: 'bn', topic: 'Greetings & Etiquette', native: 'একটু শুনুন, আমাকে সাহায্য করতে পারবেন?', translit: 'Ektu shunun, amake shahajyo korte parben?', english: 'Excuse me, could you help me?', note: 'Polite way to get attention' },
    { id: 'bn-g4', lang: 'bn', topic: 'Greetings & Etiquette', native: 'অনেক ধন্যবাদ, আপনার উপকারটা ভুলবো না।', translit: 'Onek dhonyobad, apnar upokarta bhulbo na.', english: 'Thank you so much; I will not forget your help.', note: 'Sincere thanks' },
    // Travel & Metro
    { id: 'bn-t1', lang: 'bn', topic: 'Travel & Metro', native: 'এই রাস্তাটা কি মেট্রো স্টেশনের দিকে যায়?', translit: 'Ei rastata ki metro station-er dike jay?', english: 'Does this road lead toward the metro station?', note: 'Asking directions' },
    { id: 'bn-t2', lang: 'bn', topic: 'Travel & Metro', native: 'দাদা, এয়ারপোর্ট যেতে কতক্ষণ লাগবে?', translit: 'Dada, airport jete kotokkhon lagbe?', english: 'Brother, how long will it take to reach the airport?', note: '"Dada" is warm and respectful in Bengal' },
    { id: 'bn-t3', lang: 'bn', topic: 'Travel & Metro', native: 'সামনের মোড় থেকে ডান দিকে ঘুরবেন।', translit: 'Shamner mor theke daan dike ghurben.', english: 'Please turn right from the next crossing.', note: 'daan = right, baam = left' },
    { id: 'bn-t4', lang: 'bn', topic: 'Travel & Metro', native: 'হাওড়া যাবার পরের বাস কখন ছাড়বে?', translit: 'Howrah jabar porer bus kokhon chharbe?', english: 'When does the next bus for Howrah leave?', note: 'Transit timing' },
    // Dining & Tea
    { id: 'bn-d1', lang: 'bn', topic: 'Dining & Tea', native: 'আজকের চা-টা দারুণ হয়েছে!', translit: 'Ajker cha-ta darun hoyechhe!', english: 'Today’s tea turned out wonderful!', note: 'darun = awesome/superb' },
    { id: 'bn-d2', lang: 'bn', topic: 'Dining & Tea', native: 'দুটো মাটির ভাঁড়ে চা দিন, চিনি একটু কম।', translit: 'Duto matir bhanre cha din, chini ektu kom.', english: 'Two clay-cup teas please, with slightly less sugar.', note: 'matir bhanr = classic Kolkata kulhad' },
    { id: 'bn-d3', lang: 'bn', topic: 'Dining & Tea', native: 'ঝালটা একটু কম দেবেন, প্লিজ।', translit: 'Jhalta ektu kom deben, please.', english: 'Please keep the spice level a little mild.', note: 'jhal = spicy' },
    { id: 'bn-d4', lang: 'bn', topic: 'Dining & Tea', native: 'খাবারটা সত্যিই অসাধারণ হয়েছে।', translit: 'Khabarta shotti-i oshadharon hoyechhe.', english: 'The meal is truly extraordinary.', note: 'Complimenting a host or chef' },
    // Shopping & UPI
    { id: 'bn-s1', lang: 'bn', topic: 'Shopping & UPI', native: 'দাম কত হলো? UPI করা যাবে?', translit: 'Daam koto holo? UPI kora jabe?', english: 'How much does it cost? Can I pay via UPI?', note: 'Everyday payment phrase' },
    { id: 'bn-s2', lang: 'bn', topic: 'Shopping & UPI', native: 'দাদা, দামটা আরেকটু কমান না।', translit: 'Dada, daamta arektu koman na.', english: 'Brother, please reduce the price a little.', note: 'Friendly bazaar haggling' },
    { id: 'bn-s3', lang: 'bn', topic: 'Shopping & UPI', native: 'এটা কি টাটকা? পাঁচশো গ্রাম দিয়ে দিন।', translit: 'Eta ki tatka? Panchsho gram diye din.', english: 'Is this fresh? Please give me 500 grams.', note: 'tatka = fresh' },
    { id: 'bn-s4', lang: 'bn', topic: 'Shopping & UPI', native: 'একটা পাকা রসিদ দেবেন কি?', translit: 'Ekta paka roshid deben ki?', english: 'Could you please give a proper receipt?', note: 'roshid = receipt' },
    // Work & Tech
    { id: 'bn-w1', lang: 'bn', topic: 'Work & Tech', native: 'একটু বিস্তারিত বলবেন কি?', translit: 'Ektu bistarito bolben ki?', english: 'Could you please explain in more detail?', note: 'Polite clarification' },
    { id: 'bn-w2', lang: 'bn', topic: 'Work & Tech', native: 'আমি বিকেল পাঁচটার মধ্যে আপডেট পাঠিয়ে দেবো।', translit: 'Ami bikel panchtar modhye update pathiye debo.', english: 'I will send the update by 5 PM.', note: 'bikel = late afternoon/evening' },
    { id: 'bn-w3', lang: 'bn', topic: 'Work & Tech', native: 'আমার কথা কি পরিষ্কার শোনা যাচ্ছে?', translit: 'Amar kotha ki porishkar shona jachhe?', english: 'Can you hear me clearly?', note: 'Call audio check' },
    { id: 'bn-w4', lang: 'bn', topic: 'Work & Tech', native: 'এই কাজটার শেষ তারিখ কবে?', translit: 'Ei kajtar shesh tarikh kobe?', english: 'When is the deadline for this work?', note: 'shesh tarikh = last date' },
    // Home & Family
    { id: 'bn-h1', lang: 'bn', topic: 'Home & Family', native: 'কাল সকালে এসি সার্ভিসিং-এর জন্য আসতে পারবেন?', translit: 'Kal shokale AC servicing-er jonyo ashte parben?', english: 'Can you come tomorrow morning for AC servicing?', note: 'Booking a technician' },
    { id: 'bn-h2', lang: 'bn', topic: 'Home & Family', native: 'পার্সেলটা গেটের গার্ডের কাছে রেখে দিন।', translit: 'Parcelta gate-er guard-er kachhe rekhe din.', english: 'Please leave the parcel with the gate guard.', note: 'Delivery drop-off' },
    { id: 'bn-h3', lang: 'bn', topic: 'Home & Family', native: 'সন্ধ্যেবেলা একটু আড্ডা দেওয়া যাক!', translit: 'Shondhyebela ektu adda dewa jaak!', english: 'Let’s have a nice evening chat (adda)!', note: 'adda = beloved Bengali hangout' },
    { id: 'bn-h4', lang: 'bn', topic: 'Home & Family', native: 'বাড়ি পৌঁছে একটা মেসেজ কোরো।', translit: 'Bari pouchhe ekta message koro.', english: 'Text me once you get home.', note: 'Warm familiar register ("tumi")' },
  ],
};

export const AI_PRACTICE_SCENARIOS: Record<LangCode, { label: string; prompt: string }[]> = {
  hi: [
    { label: 'Chai & Snacks', prompt: 'Let us roleplay ordering ginger chai and samosas at a Delhi stall. Start as the shopkeeper.' },
    { label: 'Metro Directions', prompt: 'Let us practice asking for metro interchange directions in Hindi. Start by greeting me at the ticket counter.' },
    { label: 'AC Technician', prompt: 'I want to practice explaining that my bedroom AC is not cooling well and scheduling a visit.' },
    { label: 'Polite Office Update', prompt: 'Help me practice giving a concise Hindi status update to a senior colleague.' },
  ],
  bn: [
    { label: 'Kolkata Cafe & Adda', prompt: 'Let us roleplay ordering clay-cup chai and telebhaja at a Kolkata cafe. Start as the host.' },
    { label: 'Market Bargaining', prompt: 'Let us practice buying fresh vegetables and paying via UPI in Bengali at Gariahat market.' },
    { label: 'Travel & Howrah', prompt: 'Let us practice asking for directions to the metro and checking train timing in Bengali.' },
    { label: 'Family Conversation', prompt: 'Help me practice a warm evening phone call with relatives in polite Bengali.' },
  ],
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

export function todayIsoDate(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function addDaysIso(dateIso: string, days: number): string {
  const base = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function getPhraseOfTheDay(lang: LangCode, dateIso: string = todayIsoDate()): PhraseItem {
  const list = LANGUAGE_PHRASEBOOK[lang];
  let hash = 0;
  const key = `${lang}:${dateIso.slice(0, 10)}`;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return list[hash % list.length];
}

export function isFlashcardDue(card: LanguageFlashcard, todayIso: string = todayIsoDate()): boolean {
  if (card.status === 'suspended') return false;
  if (!card.nextReviewDate) return true;
  return card.nextReviewDate.slice(0, 10) <= todayIso.slice(0, 10);
}

export function reviewLanguageFlashcard(
  card: LanguageFlashcard,
  knewIt: boolean,
  todayIso: string = todayIsoDate(),
): LanguageFlashcard {
  const nextBox = (knewIt ? Math.min(5, card.leitnerBox + 1) : 1) as 1 | 2 | 3 | 4 | 5;
  const intervalDays = LEITNER_BOX_DAYS[nextBox];
  const nextReviewDate = addDaysIso(todayIso, intervalDays);
  const now = new Date().toISOString();

  return {
    ...card,
    leitnerBox: nextBox,
    nextReviewDate,
    reviewCount: card.reviewCount + 1,
    correctStreak: knewIt ? card.correctStreak + 1 : 0,
    status: nextBox === 5 && knewIt ? 'mastered' : 'learning',
    updatedAt: now,
  };
}

export function computeStudyStreak(
  studyDates: string[],
  todayIso: string = todayIsoDate(),
): { currentStreak: number; longestStreak: number; studiedToday: boolean } {
  const unique = Array.from(
    new Set(studyDates.map((d) => d.slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))),
  ).sort();

  if (unique.length === 0) {
    return { currentStreak: 0, longestStreak: 0, studiedToday: false };
  }

  const dateSet = new Set(unique);
  const studiedToday = dateSet.has(todayIso);
  const yesterdayIso = addDaysIso(todayIso, -1);

  let currentStreak = 0;
  let cursor = studiedToday ? todayIso : dateSet.has(yesterdayIso) ? yesterdayIso : '';
  while (cursor && dateSet.has(cursor)) {
    currentStreak += 1;
    cursor = addDaysIso(cursor, -1);
  }

  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < unique.length; i++) {
    if (addDaysIso(unique[i - 1], 1) === unique[i]) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 1;
    }
  }

  return { currentStreak, longestStreak, studiedToday };
}

export function computeFlashcardProgress(
  cards: LanguageFlashcard[],
  lang?: LangCode,
  todayIso: string = todayIsoDate(),
): {
  total: number;
  due: number;
  mastered: number;
  learning: number;
  boxCounts: Record<1 | 2 | 3 | 4 | 5, number>;
} {
  const filtered = lang ? cards.filter((c) => c.languageCode === lang) : cards;
  const boxCounts: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let due = 0;
  let mastered = 0;
  let learning = 0;

  for (const c of filtered) {
    if (c.status === 'suspended') continue;
    boxCounts[c.leitnerBox] = (boxCounts[c.leitnerBox] ?? 0) + 1;
    if (c.status === 'mastered') mastered += 1;
    else learning += 1;
    if (isFlashcardDue(c, todayIso)) due += 1;
  }

  return { total: filtered.length, due, mastered, learning, boxCounts };
}

export function createStarterFlashcards(lang: LangCode, todayIso: string = todayIsoDate()): LanguageFlashcard[] {
  const now = new Date().toISOString();
  const picks = LANGUAGE_PHRASEBOOK[lang].filter((_, idx) => idx % 4 === 0);
  return picks.map((p) => ({
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `card-${p.id}-${Date.now()}`,
    languageCode: lang,
    topic: p.topic,
    frontText: p.native,
    backText: p.english,
    phonetic: p.translit,
    exampleSentence: p.note,
    leitnerBox: 1,
    nextReviewDate: todayIso,
    reviewCount: 0,
    correctStreak: 0,
    status: 'learning',
    tags: [lang, p.topic.toLowerCase()],
    createdAt: now,
    updatedAt: now,
  }));
}

// ---------------------------------------------------------------------------
// Postgres Bidirectional Mappers & Sync (`/api/language-companion`)
// ---------------------------------------------------------------------------

export function mapFlashcardToPgPayload(card: LanguageFlashcard): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    languageCode: card.languageCode === 'bn' ? 'bn' : 'hi',
    topic: card.topic || 'Daily',
    frontText: card.frontText,
    backText: card.backText,
    phonetic: card.phonetic || null,
    exampleSentence: card.exampleSentence || null,
    leitnerBox: Math.max(1, Math.min(5, Number(card.leitnerBox) || 1)),
    nextReviewDate: (card.nextReviewDate || todayIsoDate()).slice(0, 10),
    reviewCount: Math.max(0, Number(card.reviewCount) || 0),
    correctStreak: Math.max(0, Number(card.correctStreak) || 0),
    status:
      card.status === 'mastered' || card.status === 'suspended' ? card.status : 'learning',
    archivedAt: card.archived ? new Date().toISOString() : null,
    tags: card.tags ?? [],
    meta: {
      legacyId: card.id,
      topic: card.topic || 'Daily',
      archived: Boolean(card.archived),
    },
  };
  if (UUID_RE.test(card.id)) payload.id = card.id;
  return payload;
}

export function mapPgRowToFlashcard(row: Record<string, unknown>): LanguageFlashcard {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const rawLang = String(row.languageCode ?? row.language_code ?? 'hi').toLowerCase();
  const languageCode: LangCode = rawLang === 'bn' ? 'bn' : 'hi';
  const rawBox = Number(row.leitnerBox ?? row.leitner_box ?? 1);
  const leitnerBox = Math.max(1, Math.min(5, Number.isFinite(rawBox) ? rawBox : 1)) as
    | 1
    | 2
    | 3
    | 4
    | 5;
  const rawStatus = String(row.status ?? 'learning');
  const status: LanguageFlashcard['status'] =
    rawStatus === 'mastered' || rawStatus === 'suspended' ? rawStatus : 'learning';

  const toDateStr = (v: unknown) => {
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
    if (typeof v === 'string' && v.trim()) return v.slice(0, 10);
    return todayIsoDate();
  };
  const toTsStr = (v: unknown) => {
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
    if (typeof v === 'string' && v.trim()) return v;
    return new Date().toISOString();
  };

  return {
    id,
    languageCode,
    topic: String(row.topic ?? meta.topic ?? 'Daily') || 'Daily',
    frontText: String(row.frontText ?? row.front_text ?? ''),
    backText: String(row.backText ?? row.back_text ?? ''),
    phonetic: String(row.phonetic ?? ''),
    exampleSentence: String(row.exampleSentence ?? row.example_sentence ?? ''),
    leitnerBox,
    nextReviewDate: toDateStr(row.nextReviewDate ?? row.next_review_date),
    reviewCount: Number(row.reviewCount ?? row.review_count ?? 0) || 0,
    correctStreak: Number(row.correctStreak ?? row.correct_streak ?? 0) || 0,
    status,
    archived: Boolean(row.archivedAt ?? row.archived_at ?? meta.archived ?? false),
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    createdAt: toTsStr(row.createdAt ?? row.created_at),
    updatedAt: toTsStr(row.updatedAt ?? row.updated_at),
  };
}

export async function syncFlashcardToPostgres(card: LanguageFlashcard): Promise<void> {
  if (!canSyncWithServer()) return;
  const payload = mapFlashcardToPgPayload(card);
  const id = payload.id ? encodeURIComponent(String(payload.id)) : '';
  if (id) {
    const patchRes = await apiFetch(`/api/language-companion/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (patchRes.ok) return;
    if (patchRes.status !== 404) {
      const err = (await patchRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Failed to update flashcard (${patchRes.status}).`);
    }
  }
  const createRes = await apiFetch('/api/language-companion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!createRes.ok) {
    const err = (await createRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to save flashcard (${createRes.status}).`);
  }
}

export async function deleteFlashcardFromPostgres(id: string): Promise<void> {
  if (!canSyncWithServer() || !UUID_RE.test(id)) return;
  const res = await apiFetch(`/api/language-companion/${encodeURIComponent(id)}?hard=true`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to delete flashcard (${res.status}).`);
  }
}

export async function fetchFlashcardsFromPostgres(): Promise<LanguageFlashcard[]> {
  if (!canSyncWithServer()) return [];
  const res = await apiFetch('/api/language-companion?includeArchived=true&limit=500');
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to load flashcards (${res.status}).`);
  }
  const json = (await res.json()) as { items?: Record<string, unknown>[] };
  if (!Array.isArray(json.items)) return [];
  return json.items.map(mapPgRowToFlashcard).filter((c) => Boolean(c.frontText && c.backText));
}

// ---------------------------------------------------------------------------
// Formula-Safe CSV Export & Import
// ---------------------------------------------------------------------------

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportLanguageFlashcardsCsv(cards: LanguageFlashcard[]): string {
  const headers = [
    'id',
    'languageCode',
    'topic',
    'frontText',
    'backText',
    'phonetic',
    'exampleSentence',
    'leitnerBox',
    'nextReviewDate',
    'reviewCount',
    'correctStreak',
    'status',
    'tags',
  ];
  const lines = [
    headers.join(','),
    ...cards.map((c) =>
      [
        c.id,
        c.languageCode,
        c.topic,
        c.frontText,
        c.backText,
        c.phonetic,
        c.exampleSentence,
        c.leitnerBox,
        c.nextReviewDate,
        c.reviewCount,
        c.correctStreak,
        c.status,
        c.tags.join('; '),
      ]
        .map(csvCell)
        .join(','),
    ),
  ];
  return lines.join('\n');
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function parseLanguageFlashcardsCsv(csvText: string): LanguageFlashcard[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const col = (r: string[], names: string[]) => {
    for (const n of names) {
      const idx = headers.indexOf(n);
      if (idx >= 0 && r[idx] !== undefined) return r[idx].replace(/^'(?=[=+\-@\t\r])/, '').trim();
    }
    return '';
  };

  const now = new Date().toISOString();
  const today = todayIsoDate();
  const out: LanguageFlashcard[] = [];

  for (const r of rows.slice(1)) {
    const frontText = col(r, ['fronttext', 'front', 'native', 'phrase']);
    const backText = col(r, ['backtext', 'back', 'english', 'meaning']);
    if (!frontText || !backText) continue;

    const rawLang = col(r, ['languagecode', 'language', 'lang']).toLowerCase();
    const languageCode: LangCode = rawLang.startsWith('bn') || rawLang.startsWith('beng') ? 'bn' : 'hi';
    const rawId = col(r, ['id']);
    const id =
      rawId && UUID_RE.test(rawId)
        ? rawId
        : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `card-csv-${Date.now()}-${out.length}`;

    const boxNum = Number(col(r, ['leitnerbox', 'box']) || 1);
    const leitnerBox = Math.max(1, Math.min(5, Number.isFinite(boxNum) ? boxNum : 1)) as
      | 1
      | 2
      | 3
      | 4
      | 5;
    const rawStatus = col(r, ['status']).toLowerCase();
    const status: LanguageFlashcard['status'] =
      rawStatus === 'mastered' || rawStatus === 'suspended' ? rawStatus : 'learning';

    out.push({
      id,
      languageCode,
      topic: col(r, ['topic', 'category']) || 'Daily',
      frontText,
      backText,
      phonetic: col(r, ['phonetic', 'translit', 'transliteration']),
      exampleSentence: col(r, ['examplesentence', 'example', 'note']),
      leitnerBox,
      nextReviewDate: col(r, ['nextreviewdate']) || today,
      reviewCount: Math.max(0, Number(col(r, ['reviewcount']) || 0) || 0),
      correctStreak: Math.max(0, Number(col(r, ['correctstreak']) || 0) || 0),
      status,
      tags: col(r, ['tags'])
        .split(/[;|]/)
        .map((t) => t.trim())
        .filter(Boolean),
      createdAt: now,
      updatedAt: now,
    });
  }

  return out;
}
