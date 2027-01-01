import { useEffect, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { getSession, logout, onSessionChange } from './api.ts';
import type { Role } from './api.ts';
import { LoginScreen } from './screens/LoginScreen.tsx';
import { NewReservationScreen } from './screens/NewReservationScreen.tsx';
import { ReservationScreen } from './screens/ReservationScreen.tsx';
import { ReservationsScreen } from './screens/ReservationsScreen.tsx';
import { RoomsScreen } from './screens/RoomsScreen.tsx';
import { TodayScreen } from './screens/TodayScreen.tsx';
import { WaitlistScreen } from './screens/WaitlistScreen.tsx';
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
  habitaciones: (
    <>
      <path d="M3 19v-8m0 5h18m0 3v-5a3 3 0 0 0-3-3H3M3 6v5" />
      <circle cx="7" cy="8" r="1.6" />
    </>
  ),
  mas: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3.4" />,
};
const sections = [
  ['hoy', 'Hoy'],
  ['reservas', 'Reservas'],
  ['nueva', 'Nueva'],
  ['habitaciones', 'Habitaciones'],
  ['mas', 'Más'],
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
  // Opening a room shows a panel over the same list, which must not move.
  const screen = section === 'habitaciones' ? section : `${section}/${id}`;
  useEffect(() => {
    // Recent browsers return a promise, which must not be taken as the cleanup of the effect.
    void scrollTo(0, 0);
  }, [screen]);

  if (session === null) {
    return (
      <>
        <LoginScreen />
        <Toast />
      </>
    );
  }
  const current = section === 'espera' ? 'mas' : sections.some(([name]) => name === section) ? section : 'hoy';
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
      <main>{screenOf(section, id, session.role)}</main>
      <Toast />
    </div>
  );
}

function screenOf(section: string, id: string, role: Role): ReactNode {
  if (section === 'nueva') return <NewReservationScreen />;
  if (section === 'habitaciones') return <RoomsScreen id={id} role={role} />;
  if (section === 'espera') return <WaitlistScreen />;
  if (section === 'mas') return <MoreScreen role={role} />;
  if (section !== 'reservas') return <TodayScreen />;
  return /^[1-9]\d{0,19}$/.test(id) ? <ReservationScreen key={id} id={id} role={role} /> : <ReservationsScreen />;
}

function MoreScreen({ role }: { role: Role }) {
  return (
    <>
      <Header title="Más" />
      <section>
        <a className="row" href="#/espera">
          <span>
            <b>Lista de espera</b>
            <small>Solicitudes sin habitación</small>
          </span>
          <span aria-hidden="true">›</span>
        </a>
      </section>
      <h2>Tu cuenta</h2>
      <p>Has entrado como {role}.</p>
      <p className="muted">La sesión también termina al cerrar la pestaña.</p>
      <div className="acts">
        <button className="b" onClick={logout}>
          Cerrar sesión
        </button>
      </div>
    </>
  );
}
