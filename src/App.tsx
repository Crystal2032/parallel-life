import { AppProvider, useApp } from './state/store';
import { Home } from './screens/Home';
import { Onboarding } from './screens/Onboarding';

function Shell() {
  const { state } = useApp();
  return state.onboarding === 'pending' ? <Onboarding /> : <Home />;
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
