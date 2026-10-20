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
  Description,
  FieldError,
  Form,
  Input,
  Label,
  TextField,
} from "@heroui/react";
import AuthLayout from "../components/AuthLayout";
import { useAuth } from "../lib/auth";

const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

const SignupPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signup } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const redirectTo =
    (location.state as { from?: string } | null)?.from ?? "/interview";

  if (user) return <Navigate to={redirectTo} replace />;

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError("");
    setIsSubmitting(true);
    try {
      await signup(
        String(data.get("name")).trim(),
        String(data.get("email")),
        password
      );
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      description="Start practicing behavioral interviews in minutes."
      footer={
        <span>
          Already have an account?{" "}
          <RouterLink
            to="/login"
            state={location.state}
            className="link font-medium text-accent"
          >
            Log in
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
          name="name"
          autoFocus
          validate={(value) => (value.trim() ? null : "Enter your name")}
        >
          <Label>Full name</Label>
          <Input placeholder="Jane Doe" />
          <FieldError />
        </TextField>

        <TextField
          isRequired
          fullWidth
          variant="secondary"
          name="email"
          type="email"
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
          value={password}
          onChange={setPassword}
          validate={(value) => {
            if (value.length < 8) return "Use at least 8 characters";
            if (!/[A-Z]/.test(value)) return "Include an uppercase letter";
            if (!/[0-9]/.test(value)) return "Include a number";
            return null;
          }}
        >
          <Label>Password</Label>
          <Input placeholder="Create a password" />
          <Description>
            At least 8 characters with an uppercase letter and a number.
          </Description>
          <FieldError />
        </TextField>

        <TextField
          isRequired
          fullWidth
          variant="secondary"
          name="confirmPassword"
          type="password"
          validate={(value) =>
            value === password ? null : "Passwords do not match"
          }
        >
          <Label>Confirm password</Label>
          <Input placeholder="Re-enter your password" />
          <FieldError />
        </TextField>

        <Button
          type="submit"
          fullWidth
          size="lg"
          className="mt-2"
          isPending={isSubmitting}
        >
          Create account
        </Button>
      </Form>
    </AuthLayout>
  );
};

export default SignupPage;
