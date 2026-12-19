import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff, Kanban, KeyRound, MailCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ApiError } from "../lib/api";

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
          }) => void;
          renderButton: (
            el: HTMLElement,
            options: Record<string, unknown>
          ) => void;
        };
      };
    };
  }
}

type AuthStep = "signin" | "signup" | "verify-otp" | "forgot" | "reset";

export default function AuthPage({
  mode,
}: {
  mode: "signin" | "signup" | "forgot";
}) {
  const {
    signin,
    signup,
    verifyOtp,
    resendOtp,
    googleSignin,
    forgotPassword,
    resetPassword,
  } = useAuth();

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawRedirect = searchParams.get("redirect") || "/orgs";
  const redirectTo =
    rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")
      ? rawRedirect
      : "/orgs";

  const [step, setStep] = useState<AuthStep>(mode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

  const clearTransientInputs = () => {
    setPassword("");
    setOtp("");
    setShowPassword(false);
  };

  useEffect(() => {
    setStep(mode);
    clearTransientInputs();
    setError(null);
    setNotice(null);
  }, [mode]);

  // Render Google Sign-In button when GSI script + client ID are ready (retries if async script loads late)
  useEffect(() => {
    if (!googleClientId || (step !== "signin" && step !== "signup")) return;

    let rendered = false;
    let attempts = 0;

    const tryRenderGoogleButton = () => {
      if (rendered || !googleBtnRef.current || !window.google?.accounts?.id) {
        return false;
      }

      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: (response) => {
          if (!response.credential) return;
          setLoading(true);
          setError(null);
          googleSignin(response.credential)
            .then(() => navigate(redirectTo, { replace: true }))
            .catch((err) =>
              setError(
                err instanceof Error ? err.message : "Google sign in failed"
              )
            )
            .finally(() => setLoading(false));
        },
      });

      googleBtnRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: "outline",
        size: "large",
        width: 340,
        text: "continue_with",
      });
      rendered = true;
      return true;
    };

    if (tryRenderGoogleButton()) return;

    const timer = window.setInterval(() => {
      attempts += 1;
      if (tryRenderGoogleButton() || attempts >= 40) {
        window.clearInterval(timer);
      }
    }, 150);

    return () => {
      window.clearInterval(timer);
    };
  }, [googleClientId, googleSignin, navigate, redirectTo, step]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);

    try {
      if (step === "signin") {
        await signin(email.trim(), password);
        navigate(redirectTo, { replace: true });
      } else if (step === "signup") {
        const res = await signup(
          email.trim(),
          password,
          name.trim() || undefined
        );
        setEmail(res.email);
        setNotice(
          "We sent a 6-digit verification code to your email (check Spam if you don't see it)."
        );
        setStep("verify-otp");
      } else if (step === "verify-otp") {
        await verifyOtp(email.trim(), otp.trim());
        navigate(redirectTo, { replace: true });
      } else if (step === "forgot") {
        await forgotPassword(email.trim());
        clearTransientInputs();
        setNotice(
          "If an account exists, a 6-digit reset OTP has been sent (check Spam if you don't see it)."
        );
        setStep("reset");
      } else if (step === "reset") {
        await resetPassword(email.trim(), otp.trim(), password);
        clearTransientInputs();
        setNotice("Password reset! Sign in with your new password.");
        setStep("signin");
      }
    } catch (err) {
      if (err instanceof ApiError && err.needsVerification) {
        if (err.email) setEmail(err.email);
        clearTransientInputs();
        setNotice("Your email is not verified yet. Enter your OTP or resend.");
        setStep("verify-otp");
      } else {
        setError(err instanceof Error ? err.message : "Authentication failed");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError(null);
    setNotice(null);
    try {
      await resendOtp(email.trim());
      setNotice(
        "A fresh 6-digit OTP has been sent (check Spam if you don't see it)."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend OTP");
    }
  };

  const redirectQuery =
    redirectTo !== "/orgs" ? `?redirect=${encodeURIComponent(redirectTo)}` : "";

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
            <Kanban className="h-5 w-5" />
          </span>
          <span className="text-xl font-bold tracking-tight text-slate-900">
            FlowBoard
          </span>
        </div>

        <h1 className="mt-5 text-2xl font-bold text-slate-900">
          {step === "signin" && "Welcome Back"}
          {step === "signup" && "Create your workspace account"}
          {step === "verify-otp" && "Verify your email"}
          {step === "forgot" && "Reset your password"}
          {step === "reset" && "Choose a new password"}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {step === "verify-otp"
            ? `Enter the 6-digit code sent to ${email}`
            : step === "forgot"
              ? "We'll email you a 6-digit reset OTP."
              : step === "reset"
                ? `Enter the 6-digit code sent to ${email || "your email"} and choose a new password.`
                : "Real-time collaborative Kanban for modern teams."}
        </p>

        {notice && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs text-indigo-800">
            <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {step === "signup" && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Full Name (optional)
              </label>
              <input
                type="text"
                name="name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {(step === "signin" || step === "signup" || step === "forgot") && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Email Address
              </label>
              <input
                type="email"
                name="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {(step === "verify-otp" || step === "reset") && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                6-Digit OTP Code
              </label>
              <input
                key={`${step}-otp`}
                type="text"
                name="otp"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="Enter 6-digit code"
                required
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-center font-mono text-lg tracking-[0.4em] placeholder:tracking-normal placeholder:font-sans placeholder:text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          {(step === "signin" || step === "signup" || step === "reset") && (
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700">
                  {step === "reset" ? "New Password" : "Password"}
                </label>
                {step === "signin" && (
                  <button
                    type="button"
                    onClick={() => {
                      clearTransientInputs();
                      setError(null);
                      setNotice(null);
                      setStep("forgot");
                    }}
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative mt-1">
                <input
                  key={`${step}-password`}
                  type={showPassword ? "text" : "password"}
                  name={step === "signin" ? "password" : "new-password"}
                  autoComplete={
                    step === "signin" ? "current-password" : "new-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    step === "reset"
                      ? "Enter new password (min 6 chars)"
                      : step === "signup"
                        ? "Create password (min 6 chars)"
                        : "Enter your password"
                  }
                  minLength={6}
                  required
                  className="w-full rounded-lg border border-slate-300 py-2 pr-10 pl-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
          >
            <KeyRound className="h-4 w-4" />
            {loading
              ? "Please wait..."
              : step === "signin"
                ? "Sign In"
                : step === "signup"
                  ? "Create Account"
                  : step === "verify-otp"
                    ? "Verify & Continue"
                    : step === "forgot"
                      ? "Send Reset OTP"
                      : "Reset Password"}
          </button>
        </form>

        {step === "verify-otp" && (
          <button
            type="button"
            onClick={() => void handleResend()}
            className="mt-3 w-full text-center text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            Didn't receive a code? Resend OTP
          </button>
        )}

        {(step === "signin" || step === "signup") && googleClientId && (
          <>
            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-xs text-slate-400">or</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>
            <div ref={googleBtnRef} className="flex justify-center" />
          </>
        )}

        <p className="mt-6 text-center text-xs text-slate-500">
          {step === "signin" ? (
            <>
              Don't have an account?{" "}
              <Link
                to={`/signup${redirectQuery}`}
                className="font-semibold text-indigo-600 hover:text-indigo-700"
              >
                Sign up
              </Link>
            </>
          ) : (
            <>
              Already verified?{" "}
              <Link
                to={`/signin${redirectQuery}`}
                className="font-semibold text-indigo-600 hover:text-indigo-700"
              >
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
