import React, {useState} from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

interface AuthPageProps {
    mode: "sigin" | "signup";
}

export default function AuthPage({mode}: AuthPageProps) {
    const {signin, signup} = useAuth();
    const navigate = useNavigate();

    const [email, setEmail] = useState("");
    const [password, setPassowrd] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setSubmitting(true);

        try {
            if(mode === "sigin") {
                await signin(email.trim(), password);
            } else {
                await signup(email.trim(), password);
            }
            navigate("/orgs");
        } catch (err: any) {
            setError(err.message);
        } finally {
            setSubmitting(false);
        }
    };
}