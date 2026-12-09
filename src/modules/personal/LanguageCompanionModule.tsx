import React, { useState } from 'react';
import { Send, Volume2 } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, SegmentedTabs } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';

type LangCode = 'hi' | 'bn';

interface Phrase {
  native: string;
  translit: string;
  english: string;
  context: string;
}

const PHRASEBOOK: Record<LangCode, Phrase[]> = {
  hi: [
    { native: 'नमस्ते, आप कैसे हैं?', translit: 'Namaste, aap kaise hain?', english: 'Hello, how are you?', context: 'Greeting' },
    { native: 'मुझे यह बात और विस्तार से समझाइए।', translit: 'Mujhe yeh baat aur vistaar se samjhaiye.', english: 'Please explain this in more detail.', context: 'Work / Discussion' },
    { native: 'यहाँ से सबसे नज़दीकी मेट्रो स्टेशन कहाँ है?', translit: 'Yahan se sabse nazdeeki metro station kahan hai?', english: 'Where is the nearest metro station?', context: 'Travel' },
    { native: 'बिल कितना हुआ? क्या आप UPI लेते हैं?', translit: 'Bill kitna hua? Kya aap UPI lete hain?', english: 'How much is the bill? Do you accept UPI?', context: 'Daily errands' },
    { native: 'आज का मौसम बहुत सुहावना है।', translit: 'Aaj ka mausam bahut suhavna hai.', english: 'The weather is very pleasant today.', context: 'Small talk' },
  ],
  bn: [
    { native: 'নমস্কার, আপনি কেমন আছেন?', translit: 'Nomoshkar, apni kemon achhen?', english: 'Hello, how are you?', context: 'Greeting' },
    { native: 'একটু বিস্তারিত বলবেন কি?', translit: 'Ektu bistarito bolben ki?', english: 'Could you please explain in detail?', context: 'Discussion' },
    { native: 'এই রাস্তাটা কি স্টেশনের দিকে যায়?', translit: 'Ei rastata ki station-er dike jay?', english: 'Does this road lead toward the station?', context: 'Travel' },
    { native: 'দাম কত হলো? UPI করা যাবে?', translit: 'Daam koto holo? UPI kora jabe?', english: 'How much does it cost? Can I pay via UPI?', context: 'Daily errands' },
    { native: 'আজকের চা-টা দারুণ হয়েছে!', translit: 'Ajker cha-ta darun hoyechhe!', english: 'Today’s tea turned out wonderful!', context: 'Family / Cafe' },
  ],
};

interface ChatMsg {
  role: 'user' | 'tutor';
  text: string;
}

interface LangState {
  language: LangCode;
  history: Record<LangCode, ChatMsg[]>;
}

const DEFAULT_LANG: LangState = {
  language: 'bn',
  history: { hi: [], bn: [] },
};

export const LanguageCompanionModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<LangState>('language-companion', DEFAULT_LANG);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const lang = data.language;
  const phrases = PHRASEBOOK[lang];
  const chat = data.history[lang] || [];

  const speak = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'hi' ? 'hi-IN' : 'bn-IN';
    window.speechSynthesis.speak(u);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || loading) return;
    setMessage('');
    setLoading(true);

    const nextHistory = [...chat, { role: 'user' as const, text: trimmed }];
    setData((prev) => ({
      ...prev,
      history: { ...prev.history, [lang]: nextHistory },
    }));

    const res = await callAiEndpoint('language_tutor', trimmed, {
      language: lang === 'hi' ? 'Hindi' : 'Bengali',
    });

    const reply =
      res.text ||
      (lang === 'hi'
        ? `Offline Practice Tip: Try replying with "${phrases[0].native}" (${phrases[0].translit}). Configure GEMINI_API_KEY on the server for live dialogue.`
        : `Offline Practice Tip: Try replying with "${phrases[0].native}" (${phrases[0].translit}). Configure GEMINI_API_KEY on the server for live dialogue.`);

    setData((prev) => ({
      ...prev,
      history: { ...prev.history, [lang]: [...nextHistory, { role: 'tutor', text: reply }] },
    }));
    setLoading(false);
  };

  return (
    <ModuleShell
      moduleId="language-companion"
      exportData={data}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'history' in inc) void replace(inc as LangState);
      }}
      actions={
        <SegmentedTabs
          value={lang}
          onChange={(v) => setData((p) => ({ ...p, language: v }))}
          options={[
            { value: 'hi', label: 'Hindi (हिन्दी)' },
            { value: 'bn', label: 'Bengali (বাংলা)' },
          ]}
        />
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Daily Phrasebook */}
        <Card className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              Daily {lang === 'hi' ? 'Hindi' : 'Bengali'} Phrases
            </h2>
            <span className="text-xs text-muted-foreground">Works offline</span>
          </div>
          <div className="divide-y divide-border">
            {phrases.map((p, idx) => (
              <div key={idx} className="py-3 first:pt-0 last:pb-0 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-base font-medium text-foreground">{p.native}</div>
                  <button
                    type="button"
                    onClick={() => speak(p.native)}
                    aria-label={`Pronounce ${p.english}`}
                    className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="text-xs font-mono text-primary">{p.translit}</div>
                <div className="text-xs text-muted-foreground">
                  {p.english} · {p.context}
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* AI Conversation Practice */}
        <Card className="lg:col-span-7 p-5 flex flex-col justify-between min-h-[420px]">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">AI Conversation Practice</h2>
                <p className="text-xs text-muted-foreground">
                  Write in English, transliteration, or {lang === 'hi' ? 'Devanagari' : 'Bengali'} script.
                </p>
              </div>
              {chat.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setData((p) => ({ ...p, history: { ...p.history, [lang]: [] } }))}
                >
                  Clear Chat
                </Button>
              )}
            </div>

            <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
              {chat.length === 0 ? (
                <p className="text-xs text-muted-foreground py-8 text-center">
                  Start a conversation — e.g., &ldquo;Let&apos;s practice ordering tea and snacks at a Kolkata cafe.&rdquo;
                </p>
              ) : (
                chat.map((m, i) => (
                  <div
                    key={i}
                    className={`rounded-md px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-primary/10 text-foreground ml-8'
                        : 'bg-muted/60 text-foreground mr-8 border border-border'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-muted-foreground mb-1">
                      {m.role === 'user' ? 'You' : 'Language Tutor'}
                    </div>
                    {m.text}
                  </div>
                ))
              )}
            </div>
          </div>

          <form onSubmit={(e) => void handleSend(e)} className="mt-4 flex items-center gap-2 pt-3 border-t border-border">
            <Input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={`Practice ${lang === 'hi' ? 'Hindi' : 'Bengali'} sentence or ask for translation...`}
              disabled={loading}
            />
            <Button type="submit" disabled={loading}>
              <Send className="h-4 w-4" />
              {loading ? 'Sending...' : 'Send'}
            </Button>
          </form>
        </Card>
      </div>
    </ModuleShell>
  );
};
