import React, { useState } from "react";
import {
  Link as RouterLink,
  Navigate,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Alert,
  Button,
  FieldError,
  Form,
  Input,
  Label,
  TextField,
} from "@heroui/react";
import AuthLayout from "../components/AuthLayout";
import { useAuth } from "../lib/auth";

const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, login } = useAuth();
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Set by RequireAuth when it bounces a signed-out visitor here.
  const redirectTo =
    (location.state as { from?: string } | null)?.from ?? "/interview";

  if (user) return <Navigate to={redirectTo} replace />;

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError("");
    setIsSubmitting(true);
    try {
      await login(String(data.get("email")), String(data.get("password")));
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      description="Log in to continue practicing your interviews."
      footer={
        <span>
          Don't have an account?{" "}
          <RouterLink
            to="/signup"
            state={location.state}
            className="link font-medium text-accent"
          >
            Sign up
          </RouterLink>
        </span>
      }
    >
      <Form className="flex flex-col gap-4" onSubmit={onSubmit}>
        {error && (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{error}</Alert.Title>
            </Alert.Content>
          </Alert>
        )}

        <TextField
          isRequired
          fullWidth
          variant="secondary"
          name="email"
          type="email"
          autoFocus
          validate={(value) =>
            EMAIL_PATTERN.test(value) ? null : "Enter a valid email address"
          }
        >
          <Label>Email</Label>
          <Input placeholder="you@example.com" />
          <FieldError />
        </TextField>

        <TextField
          isRequired
          fullWidth
          variant="secondary"
          name="password"
          type="password"
        >
          <Label>Password</Label>
          <Input placeholder="Enter your password" />
          <FieldError />
        </TextField>

        <Button
          type="submit"
          fullWidth
          size="lg"
          className="mt-2"
          isPending={isSubmitting}
        >
          Log in
        </Button>
      </Form>
    </AuthLayout>
  );
};

export default LoginPage;
