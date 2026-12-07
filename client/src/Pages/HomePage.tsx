import React from "react";
import { useNavigate } from "react-router-dom";
import { Button, Card, Chip } from "@heroui/react";
import {
  ArrowRight,
  AudioLines,
  BarChart3,
  Brain,
  Camera,
  MessageSquareText,
  Sparkles,
} from "lucide-react";
import { IconTile, PageContainer } from "../components/shared";
import { useAuth } from "../lib/auth";

const FEATURES = [
  {
    icon: <Brain className="size-5" />,
    title: "Confidence scoring",
    description:
      "A speech model rates how confident you sound on every answer, on a 1–5 scale.",
  },
  {
    icon: <AudioLines className="size-5" />,
    title: "Speech analytics",
    description:
      "Track speaking rate, word count, and filler words highlighted right in your transcript.",
  },
  {
    icon: <MessageSquareText className="size-5" />,
    title: "AI feedback",
    description:
      "Get specific, actionable suggestions to sharpen the structure of each response.",
  },
];

const STEPS = [
  {
    icon: <Camera className="size-5" />,
    title: "Set up",
    description: "Enable your camera and microphone and check your levels.",
  },
  {
    icon: <AudioLines className="size-5" />,
    title: "Answer",
    description: "Record answers to behavioral questions at your own pace.",
  },
  {
    icon: <BarChart3 className="size-5" />,
    title: "Review",
    description: "Open the results dashboard to see scores and feedback.",
  },
];

const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  return (
    <PageContainer className="space-y-24 py-16 sm:py-24">
      <section className="mx-auto flex max-w-3xl flex-col items-center gap-6 text-center">
        <Chip color="accent" variant="soft">
          <Sparkles className="size-3.5" />
          AI-powered interview practice
        </Chip>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-6xl">
          {user ? `Welcome back, ${user.name.split(" ")[0]}.` : "Speak with confidence in every interview."}
        </h1>
        <p className="max-w-2xl text-lg text-muted">
          SpeakSure is an AI interview practice app that records your answers
          to behavioral questions and analyzes how you say them: confidence,
          pace, and filler words. You enable a camera and microphone, record at
          your own pace, then open the results to see scores and feedback on
          what to work on.
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          {user ? (
            <>
              <Button size="lg" onPress={() => navigate("/interview")}>
                Start interview
                <ArrowRight className="size-4" />
              </Button>
              <Button
                size="lg"
                variant="secondary"
                onPress={() => navigate("/interview-result")}
              >
                View results
              </Button>
            </>
          ) : (
            <>
              <Button size="lg" onPress={() => navigate("/signup")}>
                Get started free
                <ArrowRight className="size-4" />
              </Button>
              <Button
                size="lg"
                variant="secondary"
                onPress={() => navigate("/login")}
              >
                Log in
              </Button>
            </>
          )}
        </div>
      </section>

      <section className="space-y-8">
        <div className="space-y-2 text-center">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Everything you need to improve
          </h2>
          <p className="text-muted">
            Objective feedback on the delivery, not just the content.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {FEATURES.map((feature) => (
            <Card key={feature.title} className="p-6">
              <IconTile>{feature.icon}</IconTile>
              <Card.Header className="gap-1">
                <Card.Title className="text-base font-semibold">
                  {feature.title}
                </Card.Title>
                <Card.Description>{feature.description}</Card.Description>
              </Card.Header>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-8">
        <div className="space-y-2 text-center">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            How it works
          </h2>
          <p className="text-muted">Three steps, about ten minutes.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step, idx) => (
            <Card key={step.title} variant="secondary" className="p-6">
              <div className="flex items-center justify-between">
                <IconTile>{step.icon}</IconTile>
                <span className="text-sm font-medium text-muted">
                  Step {idx + 1}
                </span>
              </div>
              <Card.Header className="gap-1">
                <Card.Title className="text-base font-semibold">
                  {step.title}
                </Card.Title>
                <Card.Description>{step.description}</Card.Description>
              </Card.Header>
            </Card>
          ))}
        </div>
      </section>

      <section>
        <Card className="items-center gap-4 p-10 text-center">
          <Card.Header className="items-center gap-2">
            <Card.Title className="text-2xl font-semibold tracking-tight">
              Ready for your next interview?
            </Card.Title>
            <Card.Description className="text-base">
              Run a practice session now and review your results in minutes.
            </Card.Description>
          </Card.Header>
          <Card.Footer>
            <Button
              size="lg"
              onPress={() => navigate(user ? "/interview" : "/signup")}
            >
              {user ? "Start interview" : "Create your account"}
              <ArrowRight className="size-4" />
            </Button>
          </Card.Footer>
        </Card>
      </section>
    </PageContainer>
  );
};

export default HomePage;
