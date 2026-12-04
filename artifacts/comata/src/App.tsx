import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ClerkProvider, SignIn, SignUp, useAuth, useClerk } from '@clerk/react';
import { setAuthTokenGetter } from '@workspace/api-client-react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { NotebookShell } from '@/components/notebook-shell';
import { Wordmark } from '@/components/brand';
import NotFound from '@/pages/not-found';
import NotebooksPage from '@/pages/notebooks';
import EditorPage from '@/pages/editor';
import JoinPage from '@/pages/join';
import AiAdminPage from '@/pages/ai-admin';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const clerkAppearance = {
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: '#ec5a3b',
    colorForeground: '#1d2638',
    colorMutedForeground: '#56607a',
    colorDanger: '#c13a20',
    colorBackground: '#fbf6ea',
    colorInput: '#fffdf7',
    colorInputForeground: '#1d2638',
    colorNeutral: '#1d2638',
    fontFamily: "'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif",
    borderRadius: '0.75rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-[#fbf6ea] rounded-3xl w-[440px] max-w-full overflow-hidden border border-[#1d2638]/10 shadow-[0_30px_70px_-35px_rgba(29,38,56,.6)]',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: "text-[#1d2638] text-2xl font-semibold [font-family:'Fraunces',serif]",
    headerSubtitle: 'text-[#56607a]',
    socialButtonsBlockButtonText: 'text-[#1d2638] font-medium',
    formFieldLabel: 'text-[#1d2638] font-medium',
    footerActionLink: 'text-[#ec5a3b] font-semibold',
    footerActionText: 'text-[#56607a]',
    dividerText: 'text-[#56607a]',
    identityPreviewEditButton: 'text-[#ec5a3b]',
    formFieldSuccessText: 'text-[#1f8a7d]',
    alertText: 'text-[#1d2638]',
    logoBox: 'justify-center',
    logoImage: 'h-10 w-10',
    socialButtonsBlockButton: 'border border-[#1d2638]/15 bg-[#fffdf7] hover:bg-white',
    formButtonPrimary: 'bg-[#ec5a3b] text-[#fff8ee] shadow-none',
    formFieldInput: 'border border-[#1d2638]/15 bg-[#fffdf7] text-[#1d2638]',
    footerAction: 'justify-center',
    dividerLine: 'bg-[#1d2638]/10',
    alert: 'border border-[#c13a20]/30 bg-[#c13a20]/5',
    otpCodeFieldInput: 'border border-[#1d2638]/20 text-[#1d2638]',
    formFieldRow: 'gap-3',
    main: 'gap-5',
  },
};

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="graph-paper relative flex min-h-[100dvh] flex-col items-center justify-center gap-6 px-4 py-10">
      <svg viewBox="0 0 1200 200" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-1/2 h-48 w-full -translate-y-1/2 opacity-40" aria-hidden>
        <path d="M0 100 C 150 10, 300 10, 450 100 S 750 190, 900 100 S 1100 30, 1200 80" fill="none" stroke="#ec5a3b" strokeWidth="2" strokeDasharray="4 8" />
      </svg>
      <div className="relative">{children}</div>
      <p className="relative max-w-xs text-center font-display text-sm italic text-[#1d2638]/60">Ink, code and live mathematics on one surface.</p>
    </div>
  );
}

function SignInPage() {
  return (
    <AuthFrame>
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </AuthFrame>
  );
}

function SignUpPage() {
  return (
    <AuthFrame>
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </AuthFrame>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, qc]);

  return null;
}

function ClerkApiAuthSync() {
  const { getToken } = useAuth();

  useLayoutEffect(() => {
    setAuthTokenGetter(() => getToken());
    return () => setAuthTokenGetter(null);
  }, [getToken]);

  return null;
}

function Splash() {
  return (
    <div className="graph-paper grid min-h-[100dvh] place-items-center">
      <Wordmark className="ink-pulse" />
    </div>
  );
}

const DEMO_NOTEBOOK = {
  id: 'demo', title: 'The shape of a function', kind: 'canvas' as const, background: 'light' as const, role: 'EDITOR' as const, allowViewerRuns: false,
};

function HomeRoute() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <Splash />;
  if (isSignedIn) return <Redirect to="/notebooks" replace />;
  return <NotebookShell notebook={DEMO_NOTEBOOK} demo signedIn={false} profile={null} />;
}

function Protected({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const [location] = useLocation();
  if (!isLoaded) return <Splash />;
  if (!isSignedIn) {
    const back = `${window.location.origin}${basePath}${location}`;
    return <Redirect to={`/sign-in?redirect_url=${encodeURIComponent(back)}`} replace />;
  }
  return <>{children}</>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      signInFallbackRedirectUrl={`${basePath}/notebooks`}
      signUpFallbackRedirectUrl={`${basePath}/notebooks`}
      localization={{
        signIn: {
          start: {
            title: 'Back to the bench',
            subtitle: 'Sign in to your Comata notebooks',
          },
        },
        signUp: {
          start: {
            title: 'Start your teaching space',
            subtitle: 'Ink, code and live math, saved and shareable',
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <ClerkApiAuthSync />
        <TooltipProvider delayDuration={250}>
          <RoutedErrorBoundary>
            <Switch>
              <Route path="/" component={HomeRoute} />
              <Route path="/sign-in/*?" component={SignInPage} />
              <Route path="/sign-up/*?" component={SignUpPage} />
              <Route path="/join/:token" component={JoinPage} />
              <Route path="/notebooks">{() => <Protected><NotebooksPage /></Protected>}</Route>
              <Route path="/notebooks/:id">{() => <Protected><EditorPage /></Protected>}</Route>
              <Route path="/ai-admin">{() => <Protected><AiAdminPage /></Protected>}</Route>
              <Route component={NotFound} />
            </Switch>
          </RoutedErrorBoundary>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;
