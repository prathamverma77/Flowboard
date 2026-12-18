import { useAuth } from "../context/AuthContext";
import LandingCTA from "../components/landing/LandingCTA";
import LandingFeatures from "../components/landing/LandingFeatures";
import LandingFooter from "../components/landing/LandingFooter";
import LandingHero from "../components/landing/LandingHero";
import LandingNavbar from "../components/landing/LandingNavbar";
import ProductShowcase from "../components/landing/ProductShowcase";

export default function LandingPage() {
  const { token } = useAuth();
  const isAuthenticated = Boolean(token);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <LandingNavbar isAuthenticated={isAuthenticated} />
      <main>
        <LandingHero isAuthenticated={isAuthenticated} />
        <ProductShowcase />
        <LandingFeatures />
        <LandingCTA isAuthenticated={isAuthenticated} />
      </main>
      <LandingFooter />
    </div>
  );
}
