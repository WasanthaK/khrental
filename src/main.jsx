import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import DatabaseReadiness from './components/DatabaseReadiness';
import { BrowserRouter } from 'react-router-dom';
import VerifySeekerEmail from './pages/VerifySeekerEmail';
import VerifyAccountEmail from './pages/VerifyAccountEmail';
import { consumeSeekerVerificationContext } from './utils/seekerVerificationFragment';
import './index.css';
import 'bootstrap/dist/css/bootstrap.min.css';
import '@fortawesome/fontawesome-free/css/all.min.css';

// Add global error handler to catch module loading errors
window.addEventListener('error', (event) => {
  // Check if this is a script loading error (like a module import)
  if (event.filename && (
    event.filename.includes('/src/') || 
    event.message.includes('Failed to load module script') ||
    event.message.includes('Import'))
  ) {
    console.error('Module loading error detected:', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      error: event.error
    });
    event.preventDefault(); // Prevent default error handling
  }
});

// Simple error boundary for the root component
// This prevents the entire app from crashing if a component fails
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(_error) {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Root error boundary caught an error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 p-4 text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-4">Something went wrong</h1>
          <p className="mb-4">The application encountered an error. Please try refreshing the page.</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            Refresh Page
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

// Disable React.StrictMode in development to prevent double renders which can trigger HMR issues
const AppWithErrorHandling = import.meta.env.DEV ?
  <ErrorBoundary><App /></ErrorBoundary> :
  <React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>;

const root = ReactDOM.createRoot(document.getElementById('root'));
if (window.location.pathname === '/verify-email') {
  // A second email link in the same tab can change just the fragment.
  // Scrub it before rendering and give each link a fresh confirmation form.
  // Never put a credential in a React key or mount the normal auth provider.
  let revision=0;
  const openVerification=()=>{
    const initialContext = consumeSeekerVerificationContext({
      location: window.location,
      history: window.history
    });
    revision++;
    root.render(
      <React.StrictMode>
        <ErrorBoundary key={revision}>
          <DatabaseReadiness><BrowserRouter>{initialContext.accountChallenge?<VerifyAccountEmail initialContext={initialContext} />:<VerifySeekerEmail initialContext={initialContext} />}</BrowserRouter></DatabaseReadiness>
        </ErrorBoundary>
      </React.StrictMode>
    );
  };
  openVerification();
  window.addEventListener('hashchange',()=>{
    if(window.location.pathname==='/verify-email'&&window.location.hash.startsWith('#token=')){openVerification();}
  });
} else {
  root.render(<DatabaseReadiness>{AppWithErrorHandling}</DatabaseReadiness>);
}
