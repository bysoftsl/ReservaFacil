import { useEffect, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { getSession, logout, onSessionChange } from './api.ts';
import type { Role } from './api.ts';
import { LoginScreen } from './screens/LoginScreen.tsx';
import { NewReservationScreen } from './screens/NewReservationScreen.tsx';
import { ReservationScreen } from './screens/ReservationScreen.tsx';
import { ReservationsScreen } from './screens/ReservationsScreen.tsx';
import { TodayScreen } from './screens/TodayScreen.tsx';
import { Header, Toast } from './ui.tsx';

const icons: Record<string, ReactNode> = {
  hoy: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="3" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  reservas: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  nueva: <path d="M12 6v12M6 12h12" />,
  cuenta: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
};
const sections = [
  ['hoy', 'Hoy'],
  ['reservas', 'Reservas'],
  ['nueva', 'Nueva'],
  ['cuenta', 'Cuenta'],
] as const;

function useHash(): string {
  return useSyncExternalStore(
    (listener) => {
      addEventListener('hashchange', listener);
      return () => removeEventListener('hashchange', listener);
    },
    () => location.hash,
  );
}

export function App() {
  const session = useSyncExternalStore(onSessionChange, getSession);
  const [, section = '', id = ''] = useHash().split('/');
  useEffect(() => {
    // Recent browsers return a promise, which must not be taken as the cleanup of the effect.
    void scrollTo(0, 0);
  }, [section, id]);

  if (session === null) {
    return (
      <>
        <LoginScreen />
        <Toast />
      </>
    );
  }
  const current = sections.some(([name]) => name === section) ? section : 'hoy';
  return (
    // Another session must not inherit what the previous one had on screen.
    <div className="shell" key={session.token}>
      <nav aria-label="Principal">
        <span className="brand">ReservaFácil</span>
        {sections.map(([name, label]) => (
          <a
            key={name}
            href={`#/${name}`}
            className={name === 'nueva' ? 'new' : undefined}
            aria-current={name === current ? 'page' : undefined}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {icons[name]}
            </svg>
            {label}
          </a>
        ))}
      </nav>
      <main>{screenOf(current, id, session.role)}</main>
      <Toast />
    </div>
  );
}

function screenOf(section: string, id: string, role: Role): ReactNode {
  if (section === 'nueva') return <NewReservationScreen />;
  if (section === 'cuenta') return <AccountScreen role={role} />;
  if (section === 'hoy') return <TodayScreen />;
  return /^[1-9]\d{0,19}$/.test(id) ? <ReservationScreen key={id} id={id} role={role} /> : <ReservationsScreen />;
}

function AccountScreen({ role }: { role: Role }) {
  return (
    <>
      <Header title="Cuenta">
        <p>Has entrado como {role}.</p>
      </Header>
      <p className="muted">La sesión también termina al cerrar la pestaña.</p>
      <div className="acts">
        <button className="b" onClick={logout}>
          Cerrar sesión
        </button>
      </div>
    </>
  );
}
