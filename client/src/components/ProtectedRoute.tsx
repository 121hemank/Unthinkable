import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { UserRole } from "../types";

export function ProtectedRoute({ children, allowedRoles, }: {
    children: JSX.Element;
    allowedRoles: UserRole[];
}) {
    const { user, ready } = useAuth();
    if (!ready)
        return <div className="min-h-screen flex items-center justify-center text-slate-500">Checking your session…</div>;
    if (!user)
        return <Navigate to="/login" replace/>;
    if (!allowedRoles.includes(user.role))
        return <Navigate to="/" replace/>;
    return children;
}
