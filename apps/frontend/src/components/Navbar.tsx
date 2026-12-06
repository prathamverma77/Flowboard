import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Navbar() {
    const {user, signout} = useAuth();
    const navigate = useNavigate();

    const handleLogout = () => {
        signout();
        navigate("/signin");
    };

    return (
    <header className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
      <div className="flex items-center gap-4">
        <Link to="/orgs" className="text-lg font-bold text-slate-900">
          FlowBoard
        </Link>
        <Link to="/orgs" className="text-sm text-slate-600 hover:text-slate-900">
          Organizations
        </Link>
      </div>

      {user && (
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-600">{user.email}</span>
          <button
            onClick={handleLogout}
            className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100"
          >
            Sign Out
          </button>
        </div>
      )}
    </header>
  );
};