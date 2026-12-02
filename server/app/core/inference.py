"""Confidence scoring with the ONNX exports of wav2vec2 and the MLP classifier.

Both were exported from the original PyTorch wav2vec2 and Keras MLP. The
embedder is fetched from Hugging Face (`python -m app.manage fetch-model`);
the classifier is committed in app/models/.

- the embedder takes raw 16 kHz mono audio, applies wav2vec2's zero-mean /
  unit-variance input normalisation, and returns the mean-pooled last hidden
  state (768 floats);
- the classifier applies the training StandardScaler and the MLP, returning
  softmax probabilities for confidence levels 1-5.

So inference needs only onnxruntime, numpy and soundfile.
"""

from pathlib import Path

import numpy as np
import onnxruntime as ort
import soundfile as sf

CHUNK_SECONDS = 10
# wav2vec2's convolutional front end needs 400 samples (25 ms) for one frame;
# a shorter trailing chunk holds no speech worth scoring.
MIN_CHUNK_SAMPLES = 400


class ConfidenceModel:
    def __init__(
        self,
        embedder_path: Path,
        classifier_path: Path,
        sample_rate: int,
        num_threads: int,
        memory_arena: bool = True,
    ) -> None:
        self.sample_rate = sample_rate

        options = ort.SessionOptions()
        options.intra_op_num_threads = num_threads
        options.inter_op_num_threads = 1
        # The arena keeps freed buffers for reuse: faster, but it holds the
        # peak allocation (~100 MB more). Disabling it suits 1 GB machines.
        options.enable_cpu_mem_arena = memory_arena
        options.enable_mem_pattern = memory_arena
        providers = ["CPUExecutionProvider"]
        self._embedder = ort.InferenceSession(str(embedder_path), options, providers=providers)
        self._classifier = ort.InferenceSession(
            str(classifier_path), options, providers=providers
        )

    def embed(self, chunk: np.ndarray) -> np.ndarray:
        """Mean-pooled wav2vec2 features for one chunk of audio, shape (768,)."""
        (embedding,) = self._embedder.run(
            None, {"audio": chunk.astype(np.float32).reshape(1, -1)}
        )
        return embedding[0]

    def classify(self, features: np.ndarray) -> np.ndarray:
        """Confidence probabilities for levels 1-5, shape (n, 5)."""
        (probabilities,) = self._classifier.run(
            None, {"features": features.astype(np.float32).reshape(-1, features.shape[-1])}
        )
        return probabilities

    def predict_audio(self, audio: np.ndarray) -> tuple[list[int], float]:
        """Return a per-10s-chunk confidence sequence (1-5) and its average."""
        chunk_size = CHUNK_SECONDS * self.sample_rate
        chunks = [
            audio[start : start + chunk_size]
            for start in range(0, len(audio), chunk_size)
        ]
        features = [self.embed(chunk) for chunk in chunks if len(chunk) >= MIN_CHUNK_SAMPLES]
        if not features:
            return [], 0.0

        probabilities = self.classify(np.stack(features))
        prediction_sequence = [int(level) for level in probabilities.argmax(axis=1) + 1]
        average = round(sum(prediction_sequence) / len(prediction_sequence), 2)
        return prediction_sequence, average

    def predict(self, audio_path: Path) -> tuple[list[int], float]:
        """Score a mono wav at the model's sample rate (as written by convert_to_wav)."""
        audio, sample_rate = sf.read(str(audio_path), dtype="float32")
        if sample_rate != self.sample_rate:
            raise ValueError(f"Expected {self.sample_rate} Hz audio, got {sample_rate} Hz")
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        return self.predict_audio(audio)
