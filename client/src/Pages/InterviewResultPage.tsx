import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import {
  ArrowLeft,
  BarChart3,
  ChevronRight,
  Clock,
  FileText,
  MessageSquare,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { Alert, Avatar, Button, Card, Chip, Spinner } from "@heroui/react";
import {
  IconTile,
  PageContainer,
  PageHeader,
  StatCard,
} from "../components/shared";

// Type definitions
interface InterviewResponse {
  avg_prediction: number;
  numofwords: number;
  speech_rate_wpm: number;
  feedback: string;
  // Set when Gemini was unavailable and the answer was saved without feedback.
  feedback_unavailable?: boolean;
  transcript: string;
  question: string;
}

// Common filler words to highlight
const FILLER_WORDS = [
  "um",
  "uh",
  "umm",
  "uhh",
  "er",
  "ah",
  "like",
  "you know",
  "i mean",
  "sort of",
  "kind of",
  "basically",
  "actually",
  "literally",
  "so",
  "well",
  "hmm",
  "okay",
  "right",
  "yeah",
];

type InterviewStatus =
  | "recording"
  | "queued"
  | "processing"
  | "completed"
  | "failed";

interface InterviewData {
  interview_id: string;
  name: string;
  // Absent on interviews saved before analysis moved to a background queue.
  status?: InterviewStatus;
  responses: InterviewResponse[];
}

const statusOf = (interview: InterviewData): InterviewStatus =>
  interview.status ?? "completed";

const isPending = (status: InterviewStatus): boolean =>
  status === "queued" || status === "processing";

const STATUS_INFO: Record<
  Exclude<InterviewStatus, "completed">,
  { label: string; color: "accent" | "default" | "danger"; description: string }
> = {
  queued: {
    label: "Queued",
    color: "accent",
    description: "Waiting to be analyzed. This page updates automatically.",
  },
  processing: {
    label: "Analyzing",
    color: "accent",
    description: "Your answers are being analyzed. This page updates automatically.",
  },
  recording: {
    label: "Not submitted",
    color: "default",
    description: "This interview was left before it was submitted.",
  },
  failed: {
    label: "Failed",
    color: "danger",
    description: "We couldn't analyze this interview.",
  },
};

const POLL_INTERVAL_MS = 5000;

interface ApiResponse {
  results: InterviewData[];
}

type ViewMode = "list" | "detail";

const InterviewerDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { authFetch } = useAuth();
  const [interviews, setInterviews] = useState<InterviewData[]>([]);
  const [selectedInterview, setSelectedInterview] =
    useState<InterviewData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [view, setView] = useState<ViewMode>("list");

  useEffect(() => {
    fetchInterviews();
  }, []);

  const fetchInterviews = async (): Promise<void> => {
    try {
      const response = await authFetch("get_results");
      if (!response.ok) throw new Error("Failed to fetch interviews");
      const data: ApiResponse = await response.json();
      setInterviews(data.results || []);
    } catch (error) {
      // Keep showing the last list; a later poll may succeed.
      console.error("Error fetching interviews:", error);
    } finally {
      setLoading(false);
    }
  };

  // Poll while any interview is still waiting for or undergoing analysis.
  const hasPending = interviews.some((i) => isPending(statusOf(i)));
  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(fetchInterviews, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
    // fetchInterviews only reads stable setters and authFetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPending]);

  const getScoreColor = (
    score: number
  ): "success" | "accent" | "warning" | "danger" => {
    if (score >= 4) return "success";
    if (score >= 3) return "accent";
    if (score >= 2) return "warning";
    return "danger";
  };

  const calculateAvgSpeechRate = (responses: InterviewResponse[]): string => {
    if (!responses || responses.length === 0) return "0.0";
    const sum = responses.reduce((acc, r) => acc + (r.speech_rate_wpm || 0), 0);
    return (sum / responses.length).toFixed(1);
  };

  const getScoreLabel = (score: number): string => {
    if (score >= 4) return "Very Confident";
    if (score >= 3) return "Confident";
    if (score >= 2) return "Somewhat Confident";
    return "Not Confident";
  };

  const calculateOverallScore = (responses: InterviewResponse[]): string => {
    if (!responses || responses.length === 0) return "0";
    const sum = responses.reduce((acc, r) => acc + (r.avg_prediction || 0), 0);
    return (sum / responses.length).toFixed(1);
  };

  const countFillerWords = (text: string): number => {
    if (!text) return 0;

    const pattern = new RegExp(`\\b(${FILLER_WORDS.join("|")})\\b`, "gi");
    const matches = text.match(pattern);
    return matches ? matches.length : 0;
  };

  const highlightFillerWords = (text: string): React.ReactElement => {
    if (!text) return <span>No transcript available</span>;

    // Create a regex pattern that matches filler words with word boundaries
    const pattern = new RegExp(`\\b(${FILLER_WORDS.join("|")})\\b`, "gi");

    const parts: React.ReactElement[] = [];
    let lastIndex = 0;
    let match;

    // Find all matches and split the text
    const regex = new RegExp(pattern);
    while ((match = regex.exec(text)) !== null) {
      // Add text before the match
      if (match.index > lastIndex) {
        parts.push(
          <span key={`text-${lastIndex}`}>
            {text.substring(lastIndex, match.index)}
          </span>
        );
      }

      // Add the highlighted filler word
      parts.push(
        <span
          key={`filler-${match.index}`}
          className="rounded bg-warning-soft px-1 text-warning-soft-foreground"
          title="Filler word"
        >
          {match[0]}
        </span>
      );

      lastIndex = regex.lastIndex;
    }

    // Add remaining text
    if (lastIndex < text.length) {
      parts.push(
        <span key={`text-${lastIndex}`}>{text.substring(lastIndex)}</span>
      );
    }

    return <>{parts}</>;
  };

  const renderInterviewList = (): React.ReactElement => (
    <PageContainer>
      <PageHeader
        title="My Results"
        description="Review the analysis of your interview responses."
        actions={
          <Button onPress={() => navigate("/interview")}>New interview</Button>
        }
      />

      {loading ? (
        <Card className="items-center gap-4 p-12 text-center">
          <Spinner size="lg" />
          <p className="text-muted">Loading interviews...</p>
        </Card>
      ) : interviews.length === 0 ? (
        <Card className="items-center gap-3 p-12 text-center">
          <IconTile size="lg">
            <Users className="size-7" />
          </IconTile>
          <h3 className="text-xl font-semibold">No interviews yet</h3>
          <p className="text-muted">
            Complete an interview and your results will show up here.
          </p>
        </Card>
      ) : (
        <div className="grid gap-6">
          {interviews.map((interview: InterviewData) => {
            const status = statusOf(interview);
            if (status !== "completed") {
              const info = STATUS_INFO[status];
              return (
                <Card key={interview.interview_id} className="p-6">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <Avatar size="lg" color="accent" variant="soft">
                        <Avatar.Fallback>
                          {interview.name?.charAt(0).toUpperCase() || "U"}
                        </Avatar.Fallback>
                      </Avatar>
                      <div>
                        <h3 className="text-xl font-semibold">
                          {interview.name || "Untitled interview"}
                        </h3>
                        <p className="text-sm text-muted">{info.description}</p>
                      </div>
                    </div>
                    <Chip color={info.color} variant="soft">
                      {isPending(status) && <Spinner size="sm" color="current" />}
                      {info.label}
                    </Chip>
                  </div>
                </Card>
              );
            }

            const overallScore = calculateOverallScore(interview.responses);
            const totalQuestions = interview.responses?.length || 0;
            const totalWords =
              interview.responses?.reduce(
                (sum, r) => sum + (r.numofwords || 0),
                0
              ) || 0;
            const avgSpeechRate = calculateAvgSpeechRate(interview.responses);

            return (
              <button
                key={interview.interview_id}
                type="button"
                onClick={() => {
                  setSelectedInterview(interview);
                  setView("detail");
                }}
                className="group w-full rounded-3xl text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <Card className="gap-5 p-6 transition-colors group-hover:bg-surface-hover">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <Avatar size="lg" color="accent" variant="soft">
                        <Avatar.Fallback>
                          {interview.name?.charAt(0).toUpperCase() || "U"}
                        </Avatar.Fallback>
                      </Avatar>
                      <h3 className="text-xl font-semibold">
                        {interview.name || "Untitled interview"}
                      </h3>
                    </div>
                    <ChevronRight className="size-5 text-muted transition-colors group-hover:text-accent" />
                  </div>

                  <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    <StatCard
                      icon={<TrendingUp className="size-4" />}
                      label="Overall confidence"
                      value={
                        <>
                          {overallScore}
                          <span className="ml-1 text-sm font-normal text-muted">
                            / 5.0
                          </span>
                        </>
                      }
                    >
                      <Chip
                        size="sm"
                        variant="soft"
                        color={getScoreColor(parseFloat(overallScore))}
                        className="mt-1 self-start"
                      >
                        {getScoreLabel(parseFloat(overallScore))}
                      </Chip>
                    </StatCard>
                    <StatCard
                      icon={<MessageSquare className="size-4" />}
                      label="Questions"
                      value={totalQuestions}
                      hint="answered"
                    />
                    <StatCard
                      icon={<FileText className="size-4" />}
                      label="Total words"
                      value={totalWords}
                      hint="spoken"
                    />
                    <StatCard
                      icon={<Clock className="size-4" />}
                      label="Avg speech rate"
                      value={avgSpeechRate}
                      hint="words per minute"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    {interview.responses?.slice(0, 3).map((response, idx) => (
                      <div
                        key={idx}
                        className="h-2 flex-1 rounded-full bg-accent"
                        style={{ opacity: response.avg_prediction / 5 }}
                      />
                    ))}
                    {interview.responses?.length > 3 && (
                      <span className="text-sm text-muted">
                        +{interview.responses.length - 3}
                      </span>
                    )}
                  </div>
                </Card>
              </button>
            );
          })}
        </div>
      )}
    </PageContainer>
  );

  const renderInterviewDetail = (): React.ReactElement | null => {
    if (!selectedInterview) return null;

    const overallScore = calculateOverallScore(selectedInterview.responses);
    const avgFillerWordsPerResponse =
      selectedInterview.responses?.length > 0
        ? Math.round(
            selectedInterview.responses.reduce(
              (sum, r) => sum + countFillerWords(r.transcript || ""),
              0
            ) / selectedInterview.responses.length
          )
        : 0;
    const avgSpeechRate = calculateAvgSpeechRate(selectedInterview.responses);

    return (
      <PageContainer>
        <Button
          variant="ghost"
          className="mb-6"
          onPress={() => setView("list")}
        >
          <ArrowLeft className="size-4" />
          Back to interviews
        </Button>

        <Card className="mb-6 gap-6 p-6 sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <Avatar size="lg" color="accent" variant="soft" className="size-16">
                <Avatar.Fallback className="text-2xl">
                  {selectedInterview.name?.charAt(0).toUpperCase() || "U"}
                </Avatar.Fallback>
              </Avatar>
              <div className="space-y-1">
                <h1 className="text-3xl font-semibold tracking-tight">
                  {selectedInterview.name || "Untitled interview"}
                </h1>
                <Chip
                  variant="soft"
                  color={getScoreColor(parseFloat(overallScore))}
                >
                  {getScoreLabel(parseFloat(overallScore))}
                </Chip>
              </div>
            </div>
            <div className="sm:text-right">
              <div className="text-sm text-muted">Overall confidence score</div>
              <div className="text-5xl font-semibold tracking-tight">
                {overallScore}
              </div>
              <div className="text-sm text-muted">out of 5.0</div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <StatCard
              icon={<MessageSquare className="size-4" />}
              label="Avg filler words / response"
              value={avgFillerWordsPerResponse}
            />
            <StatCard
              icon={<Clock className="size-4" />}
              label="Avg speech rate"
              value={avgSpeechRate}
              hint="words per minute"
            />
            <StatCard
              icon={<BarChart3 className="size-4" />}
              label="Total responses"
              value={selectedInterview.responses?.length || 0}
            />
          </div>
        </Card>

        <div className="space-y-6">
          {selectedInterview.responses?.map((response, idx) => (
            <Card key={idx} className="gap-6 p-6">
              <Card.Header className="gap-2">
                <Chip color="accent" variant="soft" className="self-start">
                  Question {idx + 1}
                </Chip>
                <Card.Title className="text-xl font-semibold">
                  {response.question}
                </Card.Title>
              </Card.Header>

              <Card.Content className="gap-6">
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    Transcript
                  </h4>
                  <p className="text-lg leading-relaxed">
                    {highlightFillerWords(response.transcript)}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                  <StatCard
                    label="Confidence score"
                    value={response.avg_prediction?.toFixed(1) || "0.0"}
                  >
                    <Chip
                      size="sm"
                      variant="soft"
                      color={getScoreColor(response.avg_prediction)}
                      className="mt-1 self-start"
                    >
                      {getScoreLabel(response.avg_prediction)}
                    </Chip>
                  </StatCard>
                  <StatCard
                    label="Speech rate"
                    value={response.speech_rate_wpm?.toFixed(1) || 0}
                    hint="WPM"
                  />
                  <StatCard
                    label="Words spoken"
                    value={response.numofwords || 0}
                    hint="words"
                  />
                  <StatCard
                    label="Filler words"
                    value={countFillerWords(response.transcript || "")}
                    hint="detected"
                  />
                </div>

                {response.feedback && response.feedback.trim().length > 0 ? (
                  <Alert status="accent">
                    <Alert.Indicator>
                      <Sparkles className="size-4" />
                    </Alert.Indicator>
                    <Alert.Content>
                      <Alert.Title>AI feedback</Alert.Title>
                      <Alert.Description>
                        <ul className="mt-2 space-y-2">
                          {response.feedback
                            .split("\n")
                            .filter((line) => line.trim())
                            .map((line, lineIdx) => (
                              <li key={lineIdx} className="flex items-start gap-2">
                                <span>•</span>
                                <span className="flex-1">
                                  {line.replace(/^\*\s*/, "").trim()}
                                </span>
                              </li>
                            ))}
                        </ul>
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>
                ) : response.feedback_unavailable ? (
                  <Alert status="warning">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>AI feedback unavailable</Alert.Title>
                      <Alert.Description>
                        The feedback service was busy when this answer was
                        analyzed. The scores and transcript above are complete.
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>
                ) : (
                  <Alert>
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Title>No feedback available yet.</Alert.Title>
                    </Alert.Content>
                  </Alert>
                )}
              </Card.Content>
            </Card>
          ))}
        </div>
      </PageContainer>
    );
  };

  return view === "list" ? renderInterviewList() : renderInterviewDetail();
};

export default InterviewerDashboard;
