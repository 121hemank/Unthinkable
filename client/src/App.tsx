import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import Login from "./pages/Login";
import Register from "./pages/Register";
import PatientDashboard from "./pages/patient/PatientDashboard";
import DoctorDashboard from "./pages/doctor/DoctorDashboard";
import AdminDashboard from "./pages/admin/AdminDashboard";
function HomeRedirect() {
    const { user, ready } = useAuth();
    const location = useLocation();
    if (!ready)
        return <div className="min-h-screen flex items-center justify-center text-slate-500">Checking your session…</div>;
    if (!user)
        return <Navigate to="/login" replace/>;
    const path = user.role === "patient" ? "/patient" : user.role === "doctor" ? "/doctor" : "/admin";
    return <Navigate to={{ pathname: path, search: location.search }} replace/>;
}
export default function App() {
    return (<BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />}/>
          <Route path="/register" element={<Register />}/>
          <Route path="/" element={<HomeRedirect />}/>
          <Route path="/patient" element={<ProtectedRoute allowedRoles={["patient"]}>
                <PatientDashboard />
              </ProtectedRoute>}/>
          <Route path="/doctor" element={<ProtectedRoute allowedRoles={["doctor"]}>
                <DoctorDashboard />
              </ProtectedRoute>}/>
          <Route path="/admin" element={<ProtectedRoute allowedRoles={["admin"]}>
                <AdminDashboard />
              </ProtectedRoute>}/>
          
          <Route path="*" element={<Navigate to="/" replace/>}/>
        </Routes>
      </AuthProvider>
    </BrowserRouter>);
}
