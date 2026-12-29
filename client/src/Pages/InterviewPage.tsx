import React, { useState, useRef, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import {
  Camera,
  CheckCircle,
  ListChecks,
  Mic,
  Plus,
  RotateCcw,
  Send,
  SkipForward,
  Square,
  Trash2,
} from "lucide-react";
import {
  Alert,
  Button,
  Card,
  Chip,
  Description,
  Input,
  Label,
  Radio,
  RadioGroup,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  IconTile,
  PageContainer,
  PageHeader,
  StatCard,
} from "../components/shared";

// Type definitions
interface RecordedAnswer {
  question: string;
  audioBlob: Blob;
}

type Stage = "welcome" | "questions" | "setup" | "interview" | "complete";

type QuestionSource = "sample" | "custom";

interface CustomQuestion {
  id: string;
  text: string;
}

const MAX_QUESTIONS = 5;
const QUESTION_MAX_LENGTH = 1000;

const SAMPLE_QUESTIONS: string[] = [
  "Describe a situation where you showed leadership skills.",
  "Give an example of a goal you set and how you achieved it.",
];

const newCustomQuestion = (): CustomQuestion => ({
  id: crypto.randomUUID(),
  text: "",
});

// Answers are uploaded one by one; analysis starts once the interview is submitted.
type SubmitState = "idle" | "submitting" | "submitted" | "failed";

interface Quota {
  used: number;
  // null for superusers, who have no limit.
  limit: number | null;
}

// Owns the camera/microphone stream, its preview and the audio level meter.
const useMediaPreview = (stage: Stage) => {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [permissionGranted, setPermissionGranted] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>("");

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    return () => {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [stream]);

  useEffect(() => {
    if (stream && videoRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = stream;
    }
    visualizeAudio();
  }, [stream, stage]);

  const getMediaStream = async (): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
    } catch (err) {
      // NotReadableError: the default camera is held by another app (e.g. OBS
      // on Linux). Try the other cameras, such as OBS Virtual Camera, then
      // fall back to audio only since answers are analyzed as audio.
      if (err instanceof DOMException && err.name === "NotReadableError") {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cameras = devices.filter(
          (d) => d.kind === "videoinput" && d.deviceId
        );
        for (const camera of cameras) {
          try {
            return await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: camera.deviceId } },
              audio: true,
            });
          } catch {
            // Camera busy or unavailable, try the next one.
          }
        }

        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        setCameraError(
          "Your camera is in use by another application (such as OBS). Continuing with microphone only. Start the OBS Virtual Camera to see video here."
        );
        return audioStream;
      }
      throw err;
    }
  };

  const startCamera = async (): Promise<void> => {
    try {
      setCameraError("");
      const mediaStream = await getMediaStream();
      setStream(mediaStream);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
      setPermissionGranted(true);

      // Setup audio visualization
      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      const audioContext = new AudioContextClass();
      const analyser = audioContext.createAnalyser();
      const source = audioContext.createMediaStreamSource(mediaStream);
      source.connect(analyser);
      analyser.fftSize = 256;
      audioContextRef.current = audioContext;
      analyserRef.current = analyser;

      visualizeAudio();
    } catch (err) {
      console.error("Error accessing media devices:", err);
      alert("Unable to access camera/microphone. Please grant permissions.");
    }
  };

  const visualizeAudio = (): void => {
    const canvas = canvasRef.current;
    if (!canvas || !analyserRef.current) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const analyser = analyserRef.current;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const draw = (): void => {
      requestAnimationFrame(draw);
      analyser.getByteFrequencyData(dataArray);

      // Transparent so the themed container shows through.
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const barWidth = (canvas.width / bufferLength) * 2.5;
      let barHeight: number;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        barHeight = (dataArray[i] / 255) * canvas.height * 0.8;

        ctx.fillStyle = "hsl(141, 71%, 48%)";
        ctx.fillRect(x, canvas.height - barHeight, barWidth, barHeight);

        x += barWidth + 1;
      }
    };

    draw();
  };

  const stopCamera = (): void => {
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      setStream(null);
    }
    setPermissionGranted(false);
  };

  return {
    stream,
    permissionGranted,
    cameraError,
    videoRef,
    canvasRef,
    startCamera,
    stopCamera,
  };
};

const BehavioralInterview: React.FC = () => {
  const { authFetch } = useAuth();
  const [stage, setStage] = useState<Stage>("welcome");
  const [currentQuestion, setCurrentQuestion] = useState<number>(0);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordedAnswers, setRecordedAnswers] = useState<RecordedAnswer[]>([]);
  const [recordedChunks, setRecordedChunks] = useState<Blob[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [submitState, setSubmitState] = useState<SubmitState>("idle");
  const [interviewName, setInterviewName] = useState<string>("");
  const [questionSource, setQuestionSource] = useState<QuestionSource>("custom");
  const [customQuestions, setCustomQuestions] = useState<CustomQuestion[]>(
    () => [newCustomQuestion()]
  );
  const [questions, setQuestions] = useState<string[]>(SAMPLE_QUESTIONS);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedMimeTypeRef = useRef<string>("");
  const interviewIdRef = useRef<string>("");

  const {
    stream,
    permissionGranted,
    cameraError,
    videoRef,
    canvasRef,
    startCamera,
    stopCamera,
  } = useMediaPreview(stage);

  const confirmQuestions = (): void => {
    const chosen =
      questionSource === "sample"
        ? [...SAMPLE_QUESTIONS]
        : customQuestions.map(({ text }) => text.trim());
    if (
      chosen.length === 0 ||
      chosen.length > MAX_QUESTIONS ||
      chosen.some((question) => question.length === 0)
    ) {
      return;
    }
    interviewIdRef.current = crypto.randomUUID();
    setQuestions(chosen);
    setCurrentQuestion(0);
    setStage("setup");
  };

  const fetchQuota = useCallback(async (): Promise<void> => {
    try {
      const response = await authFetch("interviews/quota");
      if (response.ok) setQuota(await response.json());
    } catch (err) {
      console.error("Error fetching interview quota:", err);
    }
  }, [authFetch]);

  // Refresh on arrival and after each interview, when the count may change.
  useEffect(() => {
    if (stage === "welcome" || stage === "complete") fetchQuota();
  }, [stage, fetchQuota]);

  const limitReached =
    quota !== null && quota.limit !== null && quota.used >= quota.limit;

  const startRecording = (): void => {
    if (!stream) return;
    setRecordedChunks([]);

    let mimeType = "";
    const possibleTypes =
      stream.getVideoTracks().length > 0 ? ["video/webm"] : ["audio/webm"];

    for (const type of possibleTypes) {
      if (MediaRecorder.isTypeSupported(type)) {
        mimeType = type;
        break;
      }
    }

    const options = mimeType ? { mimeType } : {};
    const recorder = new MediaRecorder(stream, options);

    recordedMimeTypeRef.current = recorder.mimeType;

    recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data.size > 0) {
        setRecordedChunks((prev) => [...prev, e.data]);
      }
    };

    recorder.start();
    mediaRecorderRef.current = recorder;
    setIsRecording(true);
  };

  const stopRecording = (): void => {
    const mediaRecorder = mediaRecorderRef.current;
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
      setIsRecording(false);
    }
  };

  const submitAnswer = async (): Promise<void> => {
    if (recordedChunks.length === 0) {
      alert("Please record an answer before submitting.");
      return;
    }

    setIsSubmitting(true);

    const mimeType = recordedMimeTypeRef.current || "audio/webm";
    const blob = new Blob(recordedChunks, { type: mimeType });

    let extension = "webm";
    if (mimeType.includes("mp4")) extension = "mp4";
    else if (mimeType.includes("ogg")) extension = "ogg";
    else if (mimeType.includes("mpeg")) extension = "mp3";
    else if (mimeType.includes("wav")) extension = "wav";

    const formData = new FormData();
    formData.append(
      "audio",
      blob,
      `answer_${currentQuestion + 1}.${extension}`
    );
    formData.append("question", questions[currentQuestion]);
    formData.append("interview_name", interviewName.trim());

    try {
      const response = await authFetch(`interviews/${interviewIdRef.current}/answers`, {
        method: "POST",
        body: formData,
      });

      if (response.status === 403) {
        // Interview limit reached (another tab may have started one).
        const { detail } = await response.json();
        alert(detail);
        resetInterview();
        return;
      }
      if (!response.ok) throw new Error("Failed to upload answer");

      setRecordedAnswers((prev) => [
        ...prev,
        {
          question: questions[currentQuestion],
          audioBlob: blob,
        },
      ]);

      setRecordedChunks([]);

      if (currentQuestion < questions.length - 1) {
        setCurrentQuestion((prev) => prev + 1);
      } else {
        await finishInterview(recordedAnswers.length + 1);
      }
    } catch (err) {
      console.error("Error submitting answer:", err);
      alert("Failed to submit answer. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const skipQuestion = (): void => {
    setRecordedChunks([]);
    if (currentQuestion < questions.length - 1) {
      setCurrentQuestion((prev) => prev + 1);
    } else {
      finishInterview(recordedAnswers.length);
    }
  };

  // Queue the uploaded answers for analysis. An interview with every
  // question skipped was never created on the server, so there is nothing to submit.
  const finishInterview = async (answered: number): Promise<void> => {
    setStage("complete");
    if (answered === 0) return;

    setSubmitState("submitting");
    try {
      const response = await authFetch(`interviews/${interviewIdRef.current}/submit`, {
        method: "POST",
      });
      if (!response.ok) throw new Error("Failed to submit interview");
      setSubmitState("submitted");
    } catch (err) {
      console.error("Error submitting interview:", err);
      setSubmitState("failed");
    }
  };


  const resetInterview = (): void => {
    setStage("welcome");
    setCurrentQuestion(0);
    setRecordedAnswers([]);
    setRecordedChunks([]);
    setSubmitState("idle");
    setInterviewName("");
    setQuestionSource("custom");
    setCustomQuestions([newCustomQuestion()]);
    setQuestions([...SAMPLE_QUESTIONS]);
    stopCamera();
  };

  return (
    <>
      {stage === "welcome" && (
        <WelcomeStage
          quota={quota}
          limitReached={limitReached}
          interviewName={interviewName}
          onInterviewNameChange={setInterviewName}
          onContinue={() => setStage("questions")}
        />
      )}

      {stage === "questions" && (
        <QuestionsStage
          questionSource={questionSource}
          setQuestionSource={setQuestionSource}
          customQuestions={customQuestions}
          setCustomQuestions={setCustomQuestions}
          onBack={() => setStage("welcome")}
          onContinue={confirmQuestions}
        />
      )}

      {stage === "setup" && (
        <SetupStage
          videoRef={videoRef}
          canvasRef={canvasRef}
          permissionGranted={permissionGranted}
          cameraError={cameraError}
          onEnableCamera={startCamera}
          onContinue={() => setStage("interview")}
        />
      )}

      {stage === "interview" && (
        <RecordingStage
          videoRef={videoRef}
          canvasRef={canvasRef}
          questions={questions}
          currentQuestion={currentQuestion}
          answeredCount={recordedAnswers.length}
          hasRecording={recordedChunks.length > 0}
          isRecording={isRecording}
          isSubmitting={isSubmitting}
          onStartRecording={startRecording}
          onStopRecording={stopRecording}
          onSubmit={submitAnswer}
          onSkip={skipQuestion}
        />
      )}

      {stage === "complete" && (
        <CompleteStage
          submitState={submitState}
          answeredCount={recordedAnswers.length}
          questionCount={questions.length}
          quota={quota}
          limitReached={limitReached}
          onRetry={() => finishInterview(recordedAnswers.length)}
          onRestart={resetInterview}
        />
      )}
    </>
  );
};

const WelcomeStage: React.FC<{
  quota: Quota | null;
  limitReached: boolean;
  interviewName: string;
  onInterviewNameChange: (name: string) => void;
  onContinue: () => void;
}> = ({
  quota,
  limitReached,
  interviewName,
  onInterviewNameChange,
  onContinue,
}) => {
  const navigate = useNavigate();
  const { user } = useAuth();

  return (
    <PageContainer className="flex justify-center">
      <Card className="w-full max-w-2xl gap-6 p-8">
        <Card.Header className="items-center gap-2 text-center">
          <IconTile size="lg">
            <Camera className="size-7" />
          </IconTile>
          <Card.Title className="mt-2 text-3xl font-semibold tracking-tight">
            Behavioral Interview
          </Card.Title>
          <Card.Description className="text-base">
            Hi {user?.name.split(" ")[0]}! Name this session, choose your
            questions, then record your answers with your camera and
            microphone.
          </Card.Description>
        </Card.Header>

        <Card.Content className="gap-6">
          <Card variant="secondary">
            <Card.Header>
              <Card.Title className="flex items-center gap-2 font-semibold">
                <ListChecks className="size-4 text-accent" />
                Before you begin
              </Card.Title>
            </Card.Header>
            <Card.Content>
              <ul className="space-y-2 text-sm">
                {[
                  "Find a quiet, well-lit place",
                  "Allow camera and microphone access when prompted",
                  "Take a moment to think before answering",
                  "Speak clearly and give specific examples",
                ].map((tip) => (
                  <li key={tip} className="flex items-start gap-2">
                    <CheckCircle className="mt-0.5 size-4 shrink-0 text-success" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </Card.Content>
          </Card>

          {quota && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Interviews on your account</span>
              <Chip
                size="sm"
                variant="soft"
                color={limitReached ? "danger" : "accent"}
              >
                {quota.limit === null
                  ? "Unlimited"
                  : `${Math.max(quota.limit - quota.used, 0)} of ${quota.limit} left`}
              </Chip>
            </div>
          )}

          {limitReached ? (
            <>
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>Interview limit reached</Alert.Title>
                  <Alert.Description>
                    You've used all {quota?.limit} interviews on your
                    account. Your results are still available.
                  </Alert.Description>
                </Alert.Content>
              </Alert>
              <Button
                fullWidth
                size="lg"
                onPress={() => navigate("/interview-result")}
              >
                View my results
              </Button>
            </>
          ) : (
            <>
              <TextField
                isRequired
                fullWidth
                variant="secondary"
                name="interviewName"
                maxLength={100}
                value={interviewName}
                onChange={onInterviewNameChange}
              >
                <Label>Interview name</Label>
                <Input placeholder="e.g. Mock interview for Acme, round 1" />
                <Description>
                  Helps you find this interview on your results page.
                </Description>
              </TextField>
              <Button
                fullWidth
                size="lg"
                onPress={onContinue}
                isDisabled={quota === null || !interviewName.trim()}
              >
                Choose questions
              </Button>
            </>
          )}
        </Card.Content>
      </Card>
    </PageContainer>
  );
};

const QuestionsStage: React.FC<{
  questionSource: QuestionSource;
  setQuestionSource: (source: QuestionSource) => void;
  customQuestions: CustomQuestion[];
  setCustomQuestions: React.Dispatch<React.SetStateAction<CustomQuestion[]>>;
  onBack: () => void;
  onContinue: () => void;
}> = ({
  questionSource,
  setQuestionSource,
  customQuestions,
  setCustomQuestions,
  onBack,
  onContinue,
}) => {
  const customQuestionsReady = customQuestions.every(
    ({ text }) => text.trim().length > 0
  );

  const updateCustomQuestion = (id: string, text: string): void => {
    setCustomQuestions((prev) =>
      prev.map((question) =>
        question.id === id ? { ...question, text } : question
      )
    );
  };

  const addCustomQuestion = (): void => {
    setCustomQuestions((prev) =>
      prev.length >= MAX_QUESTIONS ? prev : [...prev, newCustomQuestion()]
    );
  };

  const removeCustomQuestion = (id: string): void => {
    setCustomQuestions((prev) =>
      prev.length <= 1 ? prev : prev.filter((question) => question.id !== id)
    );
  };

  return (
    <PageContainer className="flex justify-center">
      <Card className="w-full max-w-2xl gap-6 p-8">
        <Card.Header className="gap-1">
          <Card.Title className="text-3xl font-semibold tracking-tight">
            Choose your questions
          </Card.Title>
          <Card.Description className="text-base">
            Write up to {MAX_QUESTIONS} of your own, or use the two sample
            questions.
          </Card.Description>
        </Card.Header>

        <Card.Content className="gap-6">
          <RadioGroup
            name="questionSource"
            variant="secondary"
            value={questionSource}
            onChange={(value) => {
              if (value === "sample" || value === "custom") {
                setQuestionSource(value);
              }
            }}
          >
            <Label>Question set</Label>
            <Radio value="custom">
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                My own questions
              </Radio.Content>
              <Description>
                Write between 1 and {MAX_QUESTIONS} questions.
              </Description>
            </Radio>
            <Radio value="sample">
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                Sample questions
              </Radio.Content>
              <Description>
                Two ready-made behavioral questions.
              </Description>
            </Radio>
          </RadioGroup>

          {questionSource === "sample" ? (
            <ol className="space-y-3">
              {SAMPLE_QUESTIONS.map((question, index) => (
                <li
                  key={question}
                  className="flex items-center gap-3 rounded-2xl bg-surface-secondary p-4"
                >
                  <span className="w-4 shrink-0 text-center text-base font-semibold leading-none text-accent">
                    {index + 1}
                  </span>
                  <span className="leading-6">{question}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="flex flex-col gap-4">
              {customQuestions.map(({ id, text }, index) => (
                <div key={id} className="flex items-end gap-2">
                  <TextField
                    isRequired
                    fullWidth
                    variant="secondary"
                    name={`question-${index}`}
                    maxLength={QUESTION_MAX_LENGTH}
                    value={text}
                    onChange={(value) => updateCustomQuestion(id, value)}
                  >
                    <Label>Question {index + 1}</Label>
                    <Input placeholder="What would you like to be asked?" />
                  </TextField>
                  {customQuestions.length > 1 && (
                    <Button
                      isIconOnly
                      variant="ghost"
                      aria-label={`Remove question ${index + 1}`}
                      onPress={(e) => {
                        // This row unmounts, so hand focus to the next one.
                        e.target
                          .closest("div")
                          ?.nextElementSibling?.querySelector("button")
                          ?.focus();
                        removeCustomQuestion(id);
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              ))}
              <div className="flex items-center justify-between gap-3">
                <Button
                  variant="outline"
                  onPress={addCustomQuestion}
                  isDisabled={customQuestions.length >= MAX_QUESTIONS}
                >
                  <Plus className="size-4" />
                  Add question
                </Button>
                <span className="text-sm text-muted">
                  {customQuestions.length} of {MAX_QUESTIONS}
                </span>
              </div>
            </div>
          )}
        </Card.Content>

        <Card.Footer className="justify-between">
          <Button variant="ghost" onPress={onBack}>
            Back
          </Button>
          <Button
            onPress={onContinue}
            isDisabled={
              questionSource === "custom" && !customQuestionsReady
            }
          >
            Continue
          </Button>
        </Card.Footer>
      </Card>
    </PageContainer>
  );
};

const SetupStage: React.FC<{
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  permissionGranted: boolean;
  cameraError: string;
  onEnableCamera: () => void;
  onContinue: () => void;
}> = ({
  videoRef,
  canvasRef,
  permissionGranted,
  cameraError,
  onEnableCamera,
  onContinue,
}) => (
  <PageContainer className="flex justify-center">
    <Card className="w-full max-w-4xl gap-6 p-8">
      <Card.Header className="items-center gap-1 text-center">
        <Card.Title className="text-3xl font-semibold tracking-tight">
          Camera & audio setup
        </Card.Title>
        <Card.Description className="text-base">
          Check that you're visible and that the level meter moves when
          you speak.
        </Card.Description>
      </Card.Header>

      <Card.Content className="gap-4">
        <div className="relative aspect-video overflow-hidden rounded-2xl bg-surface-secondary">
          <video
            ref={videoRef}
            autoPlay
            muted
            className="h-full w-full object-cover"
          />
          {!permissionGranted && (
            <div className="absolute inset-0 flex items-center justify-center bg-surface-secondary">
              <div className="text-center text-muted">
                <Camera className="mx-auto mb-4 size-16 opacity-50" />
                <p className="text-lg">Camera preview will appear here</p>
              </div>
            </div>
          )}
        </div>

        {cameraError && (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Camera unavailable</Alert.Title>
              <Alert.Description>{cameraError}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}

        <div className="h-20 overflow-hidden rounded-2xl bg-surface-secondary">
          <canvas
            ref={canvasRef}
            width="800"
            height="80"
            className="h-full w-full"
          />
        </div>
      </Card.Content>

      <Card.Footer className="justify-center">
        {!permissionGranted ? (
          <Button size="lg" onPress={onEnableCamera}>
            <Camera className="size-5" />
            Enable camera & microphone
          </Button>
        ) : (
          <Button size="lg" onPress={onContinue}>
            <CheckCircle className="size-5" />
            Continue to interview
          </Button>
        )}
      </Card.Footer>
    </Card>
  </PageContainer>
);

const RecordingStage: React.FC<{
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  questions: string[];
  currentQuestion: number;
  answeredCount: number;
  hasRecording: boolean;
  isRecording: boolean;
  isSubmitting: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onSubmit: () => void;
  onSkip: () => void;
}> = ({
  videoRef,
  canvasRef,
  questions,
  currentQuestion,
  answeredCount,
  hasRecording,
  isRecording,
  isSubmitting,
  onStartRecording,
  onStopRecording,
  onSubmit,
  onSkip,
}) => (
  <PageContainer>
    <PageHeader
      title={`Question ${currentQuestion + 1} of ${questions.length}`}
      description="Record your answer, then submit it for analysis."
      actions={
        <Chip color="accent" variant="soft">
          {answeredCount} answered
        </Chip>
      }
    />

    <div className="grid gap-6 md:grid-cols-2">
      <Card className="gap-4">
        <div className="aspect-video overflow-hidden rounded-2xl bg-surface-secondary">
          <video
            ref={videoRef}
            autoPlay
            muted
            className="h-full w-full object-cover"
          />
        </div>
        <div className="h-24 overflow-hidden rounded-2xl bg-surface-secondary">
          <canvas
            ref={canvasRef}
            width="800"
            height="96"
            className="h-full w-full"
          />
        </div>
      </Card>

      <Card className="gap-4">
        <Card variant="secondary" className="flex-1 p-6">
          <Card.Header>
            <Card.Description className="text-xs font-semibold uppercase tracking-wide">
              Your question
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <p className="text-xl leading-relaxed">
              {questions[currentQuestion]}
            </p>
          </Card.Content>
        </Card>

        {!isRecording ? (
          <Button
            fullWidth
            size="lg"
            variant="danger"
            onPress={onStartRecording}
            isDisabled={isSubmitting}
          >
            <Mic className="size-5" />
            Start recording answer
          </Button>
        ) : (
          <Button
            fullWidth
            size="lg"
            variant="secondary"
            className="animate-pulse"
            onPress={onStopRecording}
          >
            <Square className="size-5" />
            Stop recording
          </Button>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Button
            size="lg"
            onPress={onSubmit}
            isDisabled={!hasRecording}
            isPending={isSubmitting}
          >
            {!isSubmitting && <Send className="size-5" />}
            {isSubmitting ? "Uploading..." : "Submit answer"}
          </Button>
          <Button
            size="lg"
            variant="outline"
            onPress={onSkip}
            isDisabled={isSubmitting}
          >
            <SkipForward className="size-5" />
            Skip question
          </Button>
        </div>

        {hasRecording && !isRecording && (
          <Alert status="success">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Answer recorded. Ready to submit.</Alert.Title>
            </Alert.Content>
          </Alert>
        )}
      </Card>
    </div>
  </PageContainer>
);

const CompleteStage: React.FC<{
  submitState: SubmitState;
  answeredCount: number;
  questionCount: number;
  quota: Quota | null;
  limitReached: boolean;
  onRetry: () => void;
  onRestart: () => void;
}> = ({
  submitState,
  answeredCount,
  questionCount,
  quota,
  limitReached,
  onRetry,
  onRestart,
}) => {
  const navigate = useNavigate();

  return (
    <PageContainer className="flex justify-center">
      <Card className="w-full max-w-2xl gap-6 p-8">
        <Card.Header className="items-center gap-2 text-center">
          <IconTile size="lg">
            {submitState === "submitting" ? (
              <Spinner color="current" />
            ) : (
              <CheckCircle className="size-7" />
            )}
          </IconTile>
          <Card.Title className="mt-2 text-3xl font-semibold tracking-tight">
            {submitState === "submitting"
              ? "Submitting your interview..."
              : answeredCount === 0
              ? "No answers recorded"
              : submitState === "failed"
              ? "Almost done"
              : "Interview submitted!"}
          </Card.Title>
          <Card.Description className="text-base">
            {answeredCount === 0
              ? "You skipped every question, so there's nothing to analyze."
              : "We're analyzing your answers now. Your results are usually ready on the results page within a few minutes."}
          </Card.Description>
        </Card.Header>

        <Card.Content className="gap-6">
          {submitState === "failed" && (
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>We couldn't submit your interview</Alert.Title>
                <Alert.Description>
                  Your answers are saved. Try submitting again.
                </Alert.Description>
                <Button
                  size="sm"
                  variant="danger"
                  className="mt-2"
                  onPress={onRetry}
                >
                  Retry
                </Button>
              </Alert.Content>
            </Alert>
          )}

          <div className="grid grid-cols-2 gap-4">
            <StatCard
              label="Questions answered"
              value={answeredCount}
            />
            <StatCard label="Total questions" value={questionCount} />
          </div>

          {quota && quota.limit !== null && (
            <p className="text-center text-sm text-muted">
              {limitReached
                ? `You've used all ${quota.limit} interviews on your account.`
                : `${quota.limit - quota.used} of ${quota.limit} interviews left on your account.`}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Button
              size="lg"
              onPress={() => navigate("/interview-result")}
            >
              View results
            </Button>
            <Button
              size="lg"
              variant="secondary"
              onPress={onRestart}
              isDisabled={limitReached}
            >
              <RotateCcw className="size-4" />
              Start new interview
            </Button>
          </div>
        </Card.Content>
      </Card>
    </PageContainer>
  );
};

export default BehavioralInterview;
