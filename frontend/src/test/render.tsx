import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { AppRoutes } from '../App';
import { AppProvider } from '../app/AppProvider';
import { MockApi } from '../lib/mockApi';

/** Renders the real routes + layout in mock mode, signed in as the demo user. */
export async function renderApp(path = '/', { signedIn = true } = {}) {
  const api = new MockApi();
  if (signedIn) await api.signInDemo();
  const session = await api.getSession();
  const utils = render(
    <AppProvider api={api} initialSession={session}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
  return { api, ...utils };
}
