import { useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import { api, setMemoryToken } from '../lib/api.ts';

interface AuthOnboardingProps {
  onAuthenticated: () => Promise<void>;
}

export function AuthOnboarding({ onAuthenticated }: AuthOnboardingProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await api.register({
          email,
          name,
          password,
          workspaceName: workspaceName || undefined,
        });
        setMemoryToken(res.token);
      } else {
        const res = await api.login({ email, password });
        setMemoryToken(res.token);
      }
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Přihlášení se nezdařilo.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoAccess(demoEmail: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await api.demoLogin(demoEmail);
      setMemoryToken(res.token);
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vstup do ukázkového workspace selhal.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#000000] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 clean zones */}
      <header className="border-b border-[#191E28] px-6 py-4 flex items-center justify-between gap-8 max-w-6xl w-full mx-auto">
        <a
          href="/"
          className="text-lg font-semibold text-slate-100 whitespace-nowrap shrink-0 font-['Bricolage_Grotesque']"
        >
          PavelAI Studio
        </a>
        <nav className="hidden md:flex items-center gap-6 text-sm text-slate-400">
          <a href="#asistent" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
            AI Asistent
          </a>
          <a href="#schvalovani" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
            Schvalování
          </a>
          <a href="#audit" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
            Audit & Kredity
          </a>
          <a href="#brana" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
            Local-First
          </a>
        </nav>
        <button
          type="button"
          onClick={() => handleDemoAccess('architekt@pavelai.cz')}
          disabled={loading}
          className="px-4 py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          Spustit studio
        </button>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-6 space-y-6">
          <p className="text-xs font-medium text-amber-400">
            Konverzační AI orchestrace · Local-First · Lidské schvalování
          </p>
          <h1 className="text-4xl lg:text-5xl font-bold text-slate-100 leading-tight">
            Zadejte cíl přirozeným jazykem. Bezpečná orchestrace běží na pozadí.
          </h1>
          <p className="text-base text-slate-400 leading-relaxed max-w-xl">
            Jednoduché rozhraní ve stylu osobního AI agenta, pod kterým pracuje deterministický DAG,
            kreditní účetnictví, politika T0–T4 a zapečetěný SHA-256 auditní výstup.
          </p>

          <div id="asistent" className="pt-5 border-t border-[#191E28] grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div id="schvalovani">
              <div className="text-sm font-semibold text-slate-100">Lidská kontrola</div>
              <div className="mt-1 text-xs text-slate-400">
                Rizikové kroky se automaticky pozastaví a čekají na vaše potvrzení jedním klikem.
              </div>
            </div>
            <div id="audit">
              <div className="text-sm font-semibold text-slate-100">Čistý výstup</div>
              <div className="mt-1 text-xs text-slate-400">
                Přehledné karty výsledků se zapečetěným exportem místo nepřehledných logů.
              </div>
            </div>
            <div id="brana">
              <div className="text-sm font-semibold text-slate-100">Zero-API-Key</div>
              <div className="mt-1 text-xs text-slate-400">
                Funguje ihned lokálně bez externích klíčů i s volitelnými modely na serveru.
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => handleDemoAccess('architekt@pavelai.cz')}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <span>Vstoupit jako vlastník (Owner)</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleDemoAccess('auditor@pavelai.cz')}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-[#0A0C10] hover:bg-[#141821] text-slate-200 border border-[#1C212B] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <span>Ukázka pro pozorovatele (Viewer)</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="bg-[#0A0C10] border border-[#1C212B] rounded-xl p-6 sm:p-8 max-w-md mx-auto w-full">
            <div className="flex items-center gap-1 p-1 bg-[#050608] border border-[#191E28] rounded-lg mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-[#161B24] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Přihlášení
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-[#161B24] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Nový účet
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' ? (
                <>
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                      Celé jméno
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Jana Horáková"
                      className="w-full px-3 py-2 text-sm bg-[#000000] border border-[#222834] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-ws" className="block text-xs font-medium text-slate-300 mb-1.5">
                      Název workspace
                    </label>
                    <input
                      id="auth-ws"
                      type="text"
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Např. Produkční tým Praha"
                      className="w-full px-3 py-2 text-sm bg-[#000000] border border-[#222834] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </>
              ) : null}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Pracovní e-mail
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="jmeno@firma.cz"
                  className="w-full px-3 py-2 text-sm bg-[#000000] border border-[#222834] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Heslo
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimálně 8 znaků"
                  className="w-full px-3 py-2 text-sm bg-[#000000] border border-[#222834] rounded-lg text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              {error ? (
                <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {mode === 'register' ? (
                  <>
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    <span>Vytvořit účet a workspace</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    <span>Přihlásit se do studia</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
