import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { CURRENCIES } from '@supplysense/contracts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { authApi } from '../../api/endpoints.js';
import { Button, Card, Field, Input, Select } from '../../components/ui/primitives.jsx';

function AuthLayout({ title, subtitle, children, footer }) {
  const { resolvedScheme, toggleScheme } = useTheme();
  return (
    <div
      className="min-h-screen flex flex-col justify-center items-center px-4 py-10 relative"
      style={{ background: 'var(--bg-canvas)' }}
    >
      <button
        type="button"
        onClick={toggleScheme}
        aria-label={resolvedScheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border cursor-pointer"
        style={{
          background: 'var(--bg-surface)',
          borderColor: 'var(--border)',
          color: 'var(--text-primary)',
        }}
      >
        {resolvedScheme === 'dark' ? (
          <Sun className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Moon className="h-4 w-4" aria-hidden="true" />
        )}
      </button>

      <main className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <span
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl font-bold text-base"
            style={{ background: 'var(--brand)', color: 'var(--brand-text)' }}
            aria-hidden="true"
          >
            SS
          </span>
          <div>
            <span className="block text-xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              SupplySense
            </span>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
              Procurement &amp; Supplier Risk Intelligence
            </span>
          </div>
        </div>

        <Card className="p-6 sm:p-7">
          <h1 className="text-xl font-semibold m-0" style={{ color: 'var(--text-primary)' }}>
            {title}
          </h1>
          {subtitle && (
            <p className="text-sm mt-1 mb-5" style={{ color: 'var(--text-muted)' }}>
              {subtitle}
            </p>
          )}
          {children}
        </Card>

        {footer && (
          <div className="text-center mt-4 text-sm" style={{ color: 'var(--text-muted)' }}>
            {footer}
          </div>
        )}
      </main>
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, minLength, required = true }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        name={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        minLength={minLength}
        required={required}
        className="pr-10"
      />
      <button
        type="button"
        aria-pressed={visible}
        aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible((v) => !v)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 cursor-pointer"
        style={{ color: 'var(--text-muted)' }}
      >
        {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo =
    typeof location.state?.from === 'string' && location.state.from.startsWith('/')
      ? location.state.from
      : '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login({ email, password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message || 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in to SupplySense"
      subtitle="Enter your organization credentials to continue."
      footer={
        <>
          New organization?{' '}
          <Link to="/register" className="font-medium underline" style={{ color: 'var(--brand)' }}>
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-lg border px-3 py-2 text-sm"
            style={{
              background: 'var(--danger-bg)',
              color: 'var(--danger-text)',
              borderColor: 'var(--danger-border)',
            }}
          >
            {error}
          </div>
        )}

        <Field label="Email address" htmlFor="login-email" required>
          <Input
            id="login-email"
            name="email"
            type="email"
            autoComplete="username"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </Field>

        <Field label="Password" htmlFor="login-password" required>
          <PasswordInput
            id="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </Field>

        <div className="flex justify-end">
          <Link
            to="/forgot-password"
            className="text-xs font-medium no-underline hover:underline"
            style={{ color: 'var(--brand)' }}
          >
            Forgot password?
          </Link>
        </div>

        <Button type="submit" loading={submitting} className="w-full" size="lg">
          Sign in
        </Button>

        {import.meta.env.DEV && (
          <div
            className="rounded-lg border px-3 py-2.5 text-xs space-y-1"
            style={{
              background: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <p className="font-medium m-0" style={{ color: 'var(--text-secondary)' }}>
              Demo account (after running <code>npm run seed</code>)
            </p>
            <p className="m-0 font-mono-data">admin@supplysense.demo / Demo@1234</p>
          </div>
        )}
      </form>
    </AuthLayout>
  );
}

export function RegisterPage() {
  useDocumentTitle('Create organization');
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    organizationName: '',
    defaultCurrency: 'INR',
    timezone: 'Asia/Kolkata',
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const update = (k) => (e) => setForm((prev) => ({ ...prev, [k]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await register(form);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create your workspace"
      subtitle="Provision an isolated organization with Admin access and a default warehouse."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium underline" style={{ color: 'var(--brand)' }}>
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-lg border px-3 py-2 text-sm"
            style={{
              background: 'var(--danger-bg)',
              color: 'var(--danger-text)',
              borderColor: 'var(--danger-border)',
            }}
          >
            {error}
          </div>
        )}

        <Field label="Full name" htmlFor="reg-name" required>
          <Input id="reg-name" name="name" autoComplete="name" value={form.name} onChange={update('name')} required />
        </Field>

        <Field label="Work email" htmlFor="reg-email" required>
          <Input
            id="reg-email"
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={form.email}
            onChange={update('email')}
            required
          />
        </Field>

        <Field label="Organization name" htmlFor="reg-org" required>
          <Input
            id="reg-org"
            name="organizationName"
            autoComplete="organization"
            value={form.organizationName}
            onChange={update('organizationName')}
            required
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Currency" htmlFor="reg-currency">
            <Select id="reg-currency" value={form.defaultCurrency} onChange={update('defaultCurrency')}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Timezone" htmlFor="reg-tz">
            <Input id="reg-tz" value={form.timezone} onChange={update('timezone')} />
          </Field>
        </div>

        <Field
          label="Password"
          htmlFor="reg-password"
          hint="8+ characters with uppercase, lowercase, and a number."
          required
        >
          <PasswordInput
            id="reg-password"
            value={form.password}
            onChange={update('password')}
            autoComplete="new-password"
            minLength={8}
          />
        </Field>

        <Button type="submit" loading={submitting} className="w-full" size="lg">
          Create organization
        </Button>
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  useDocumentTitle('Reset password');
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await authApi.forgotPassword(email);
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Forgot password"
      subtitle="Request a password reset token for your account."
      footer={
        <Link to="/login" className="font-medium underline" style={{ color: 'var(--brand)' }}>
          Back to sign in
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--danger-bg)', color: 'var(--danger-text)', borderColor: 'var(--danger-border)' }}>
            {error}
          </div>
        )}
        {result && (
          <div role="status" className="rounded-lg border px-3 py-3 text-sm space-y-2" style={{ background: 'var(--info-bg)', color: 'var(--info-text)', borderColor: 'var(--info-border)' }}>
            <p className="m-0">{result.message}</p>
            {result.devResetToken && (
              <div className="space-y-1">
                <p className="text-xs font-medium m-0">Dev Reset Token (non-production; reset email also queued):</p>
                <p className="font-mono-data text-xs break-all m-0">{result.devResetToken}</p>
                <Link
                  to={`/reset-password?token=${encodeURIComponent(result.devResetToken)}`}
                  className="text-xs font-semibold underline"
                >
                  Continue to reset password
                </Link>
              </div>
            )}
          </div>
        )}

        <Field label="Email address" htmlFor="fp-email" required>
          <Input id="fp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Button type="submit" loading={submitting} className="w-full">
          Request reset token
        </Button>
      </form>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  useDocumentTitle('Set new password');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialToken = searchParams.get('token') || '';
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const redirectTimerRef = useRef(null);

  useEffect(() => () => {
    if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await authApi.resetPassword({ token, newPassword });
      setDone(true);
      redirectTimerRef.current = setTimeout(() => navigate('/login'), 1500);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Set a new password"
      subtitle="Enter your reset token and choose a strong password."
      footer={
        <Link to="/login" className="font-medium underline" style={{ color: 'var(--brand)' }}>
          Back to sign in
        </Link>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--danger-bg)', color: 'var(--danger-text)', borderColor: 'var(--danger-border)' }}>
            {error}
          </div>
        )}
        {done && (
          <div role="status" className="rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--success-bg)', color: 'var(--success-text)', borderColor: 'var(--success-border)' }}>
            Password updated! Redirecting to sign in...
          </div>
        )}
        <Field label="Reset token" htmlFor="rp-token" required>
          <Input id="rp-token" value={token} onChange={(e) => setToken(e.target.value)} required />
        </Field>
        <Field label="New password" htmlFor="rp-password" hint="At least 8 characters with uppercase, lowercase, and a number." required>
          <PasswordInput id="rp-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={8} />
        </Field>
        <Button type="submit" loading={submitting} className="w-full">
          Update password
        </Button>
      </form>
    </AuthLayout>
  );
}
