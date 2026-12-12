import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { AppProvider } from './app/AppProvider';
import { createDataApi, errorMessage } from './lib/data';
import { registerServiceWorker } from './registerSw';

const root = createRoot(document.getElementById('root')!);

createDataApi()
  .then(async (api) => {
    const session = await api.getSession();
    root.render(
      <StrictMode>
        <AppProvider api={api} initialSession={session}>
          <App />
        </AppProvider>
      </StrictMode>,
    );
  })
  .catch((e) => {
    const p = document.createElement('p');
    p.style.padding = '2rem';
    p.textContent = `Failed to start: ${errorMessage(e)}`; // textContent: never HTML
    document.body.replaceChildren(p);
  });

registerServiceWorker();
