"""Local image captioning for still thumbnails and silent previews."""
from functools import lru_cache
import subprocess

REPO = "Xenova/vit-gpt2-image-captioning"
REVISION = "077550ae0729f9af280c9d885ea9b0380fc8e815"


@lru_cache(maxsize=1)
def load():
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import LocalEntryNotFoundError
    from tokenizers import Tokenizer

    def path(file):
        try:
            return hf_hub_download(REPO, file, revision=REVISION, local_files_only=True)
        except LocalEntryNotFoundError:
            return hf_hub_download(REPO, file, revision=REVISION)

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.inter_op_num_threads = 1

    def session(name):
        return ort.InferenceSession(path("onnx/" + name + "_quantized.onnx"), opts,
                                    providers=["CPUExecutionProvider"])

    return session("encoder_model"), session("decoder_model"), Tokenizer.from_file(path("tokenizer.json"))


def frame(clip, *, poster=False, still=False):
    # Preview MP4s are faststart. Pick a frame in the middle sample, even for very short clips.
    mode = ["-frames:v", "1", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2pipe"] if poster else [
        "-frames:v", "1", "-s", "224x224", "-pix_fmt", "rgb24", "-f", "rawvideo"]
    for seek in (("0",) if still else ("2.5", "0")):
        image = subprocess.check_output(
            ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "pipe", "-threads", "1",
             "-i", "pipe:0", "-ss", seek, "-threads", "1", *mode, "pipe:1"], input=clip, timeout=30)
        if image:
            return image
    raise ValueError("No usable preview frame")


def caption(clip, *, still=False):
    import numpy as np

    encoder, decoder, tokenizer = load()
    rgb = np.frombuffer(frame(clip, still=still), dtype=np.uint8).reshape(224, 224, 3)
    pixels = rgb.transpose(2, 0, 1)[None].astype(np.float32) / 127.5 - 1
    hidden = encoder.run(None, {"pixel_values": pixels})[0]
    end = 50256
    tokens = [end]
    for _ in range(22):
        logits = decoder.run(["logits"], {"input_ids": np.array([tokens], dtype=np.int64),
                                         "encoder_hidden_states": hidden})[0][0, -1]
        # Block a repeated bigram, a common greedy decoding loop.
        for a, b in zip(tokens, tokens[1:]):
            if a == tokens[-1]:
                logits[b] = -np.inf
        token = int(logits.argmax())
        if token == end:
            break
        tokens.append(token)
    return tokenizer.decode(tokens[1:]).strip(" .")
