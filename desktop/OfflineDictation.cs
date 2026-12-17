using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using NAudio.Wave;
using SherpaOnnx;

namespace GLMCode;

// The desktop launches this mode only after checking the focused user's gesture.
// Wave replay shares the exact segmentation and decoder without opening a device.
internal sealed class OfflineDictation : IDisposable
{
    private const int Rate = 16000, Frame = 512, Lead = 12 * Frame;
    private readonly Task<OfflineRecognizer> loading;
    private readonly VoiceActivityDetector detector;
    private readonly List<float> audio = new(20 * Rate);
    private int previousLevel = -1, nextPreview;
    private bool speaking;
    private string prefix = "", preview = "";

    private OfflineDictation()
    {
        // The native library marshals Windows paths using a legacy code page.
        // Keep all paths passed to it relative, even in a Chinese install folder.
        Directory.SetCurrentDirectory(AppContext.BaseDirectory);
        var dir = Path.Combine("models", "asr");
        string Asset(string name)
        {
            var path = Path.Combine(dir, name);
            if (!File.Exists(path) || new FileInfo(path).Length == 0) throw new FileNotFoundException(name);
            return path;
        }
        var config = new OfflineRecognizerConfig();
        config.FeatConfig.SampleRate = Rate;
        config.FeatConfig.FeatureDim = 80;
        config.ModelConfig.SenseVoice.Model = Asset("model.int8.onnx");
        config.ModelConfig.SenseVoice.Language = "zh";
        config.ModelConfig.SenseVoice.UseInverseTextNormalization = 1;
        config.ModelConfig.Tokens = Asset("tokens.txt");
        config.ModelConfig.Provider = "cpu";
        config.ModelConfig.NumThreads = 2;
        var vad = new VadModelConfig { SampleRate = Rate, NumThreads = 1, Provider = "cpu" };
        vad.SileroVad.Model = Asset("silero_vad.onnx");
        vad.SileroVad.WindowSize = Frame;
        vad.SileroVad.Threshold = .45f;
        vad.SileroVad.MinSpeechDuration = .13f;
        vad.SileroVad.MinSilenceDuration = .58f;
        vad.SileroVad.MaxSpeechDuration = 18;
        // A failed native VAD initialization otherwise looks like endless silence.
        if (Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(vad.SileroVad.Model)))
            != "9E2449E1087496D8D4CABA907F23E0BD3F78D91FA552479BB9C23AC09CBB1FD6")
            throw new InvalidDataException("Invalid Silero VAD");
        detector = new VoiceActivityDetector(vad, 30);
        // Start speech detection while the larger model loads. The first words
        // are captured immediately, including a greeting spoken at cold start.
        loading = Task.Run(() =>
        {
            var engine = new OfflineRecognizer(config);
            using var probe = engine.CreateStream();
            if (probe.Handle != IntPtr.Zero) return engine;
            engine.Dispose();
            throw new InvalidDataException("Cannot create recognizer");
        });
    }

    public static int Run(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var phase = "engine";
        try
        {
            if (args is ["--transcribe-wave", var file])
            {
                var path = Path.GetFullPath(file);
                using var engine = new OfflineDictation();
                phase = "wave";
                engine.Replay(path);
            }
            else if (args is ["--dictation", var key, var parentId, "voice" or "draft"] &&
                Guid.TryParse(key, out var session) && int.TryParse(parentId, out int pid))
            {
                using var parent = Process.GetProcessById(pid);
                if (!string.Equals(parent.MainModule?.FileName, Environment.ProcessPath, StringComparison.OrdinalIgnoreCase))
                    return 2;
                using var stop = EventWaitHandle.OpenExisting(@"Local\GLMCode.Dictation." + session);
                if (parent.HasExited || stop.WaitOne(0)) return 0;
                using var engine = new OfflineDictation();
                if (parent.HasExited || stop.WaitOne(0)) return 0;
                phase = "input";
                engine.Record(parent, stop, args[3] == "voice" ? 1800 : 60);
            }
            else return 2;
            Console.WriteLine("END");
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine("ERROR " + (ex is InvalidDataException && phase == "input" ? "engine" : phase));
            Console.Error.WriteLine(ex.Message);
            return 1;
        }
    }

    private void Record(Process parent, EventWaitHandle stop, int seconds)
    {
        // Never run inference in the device callback. A bounded queue absorbs CPU
        // spikes; if it overflows, fail the session instead of submitting torn words.
        using var frames = new BlockingCollection<byte[]>(192);
        using var mic = new WaveIn
        {
            DeviceNumber = -1, WaveFormat = new WaveFormat(Rate, 16, 1),
            BufferMilliseconds = 32, NumberOfBuffers = 6
        };
        Exception? failure = null;
        mic.DataAvailable += (_, e) =>
        {
            if (e.BytesRecorded > 0 && !frames.TryAdd(e.Buffer[..e.BytesRecorded]))
                Interlocked.CompareExchange(ref failure, new IOException("Audio input overrun"), null);
        };
        mic.RecordingStopped += (_, e) =>
        {
            if (e.Exception != null) Interlocked.CompareExchange(ref failure, e.Exception, null);
            frames.CompleteAdding();
        };
        mic.StartRecording();
        Console.WriteLine("READY");
        var timer = Stopwatch.StartNew();
        bool finishing = false;
        while (!frames.IsCompleted)
        {
            if (parent.HasExited) return;
            if (Volatile.Read(ref failure) is { } fault) throw fault;
            if (!finishing && (timer.Elapsed.TotalSeconds >= seconds || stop.WaitOne(0)))
            {
                finishing = true;
                mic.StopRecording();
            }
            if (loading.IsFaulted) loading.GetAwaiter().GetResult();
            if (frames.TryTake(out var bytes, 64)) Accept(bytes, loading.IsCompletedSuccessfully && frames.Count < 3 && !finishing);
        }
        if (failure != null || !finishing) throw failure ?? new IOException("Microphone disconnected");
        Finish();
    }

    private void Replay(string file)
    {
        using var wav = new WaveFileReader(file);
        var fmt = wav.WaveFormat;
        if (fmt.Encoding != WaveFormatEncoding.Pcm || fmt.Channels != 1 ||
            fmt.BitsPerSample != 16 || fmt.SampleRate != Rate)
            throw new InvalidDataException("Expected mono 16 kHz PCM16");
        Console.WriteLine("READY");
        var bytes = new byte[Frame * 2];
        int length;
        while ((length = wav.Read(bytes, 0, bytes.Length)) > 0) Accept(bytes.AsSpan(0, length), true);
        Finish();
    }

    private void Accept(ReadOnlySpan<byte> bytes, bool allowPreview)
    {
        var pcm = MemoryMarshal.Cast<byte, short>(bytes);
        if (pcm.IsEmpty) return;
        var samples = new float[pcm.Length];
        double energy = 0;
        for (int i = 0; i < pcm.Length; i++)
        {
            float value = samples[i] = pcm[i] / 32768f;
            energy += value * value;
        }
        int level = (int)Math.Round(100 * Math.Sqrt(Math.Sqrt(energy / samples.Length)));
        if (level != previousLevel) Console.WriteLine("LEVEL " + level);
        previousLevel = level;
        Detect(samples, allowPreview);
    }

    private void Detect(float[] samples, bool allowPreview)
    {
        audio.AddRange(samples);
        detector.AcceptWaveform(samples);
        bool ended = !detector.IsEmpty();
        if (!speaking)
        {
            if (!detector.IsSpeechDetected() && !ended)
            {
                // Retain the syllable before Silero confirms speech, particularly
                // for brief greetings and soft initial consonants.
                if (audio.Count > Lead) audio.RemoveRange(0, audio.Count - Lead);
                return;
            }
            speaking = true;
            Console.WriteLine("SPEECH");
            nextPreview = audio.Count + Rate / 4;
        }
        if (ended)
        {
            while (!detector.IsEmpty()) detector.Pop();
            var text = prefix + Decode();
            Console.WriteLine(text.Length > 0 ? "TEXT " + text : "REJECTED");
            speaking = false;
            preview = prefix = "";
            audio.Clear();
            return;
        }
        // A long uninterrupted passage must not grow memory or start a task
        // halfway through. Only an endpoint can commit text.
        if (audio.Count >= 16 * Rate)
        {
            prefix += Decode();
            audio.Clear();
            nextPreview = Rate;
        }
        if (!allowPreview || audio.Count < nextPreview || audio.Count > 6 * Rate) return;
        var partial = prefix + Decode();
        if (partial.Length > 0 && partial != preview) Console.WriteLine("PARTIAL " + partial);
        preview = partial;
        nextPreview = audio.Count + (audio.Count < 2 * Rate ? Rate / 2 : Rate);
    }

    private string Decode()
    {
        if (audio.Count < Rate / 10) return "";
        // VAD boundaries land on 32 ms blocks. Trim excess pauses, keep quiet
        // consonants and give short phrases a consistent feature alignment
        // regardless of when the previous sentence ended.
        float peak = 0;
        foreach (float value in audio) peak = Math.Max(peak, Math.Abs(value));
        if (peak < .001f) return "";
        float gate = .02f * peak;
        int start = 0, end = audio.Count;
        while (start < end && Math.Abs(audio[start]) < gate) start++;
        while (end > start && Math.Abs(audio[end - 1]) < gate) end--;
        const int before = Rate * 120 / 1000, after = Rate * 160 / 1000;
        var input = new float[before + (end - start) + after];
        int offset = Math.Max(0, start - before);
        audio.CopyTo(offset, input, before - (start - offset), Math.Min(audio.Count, end + after) - offset);
        float gain = Math.Min(8f, .75f / peak);
        for (int i = 0; i < input.Length; i++) input[i] *= gain;
        var recognizer = loading.GetAwaiter().GetResult();
        using var stream = recognizer.CreateStream();
        stream.AcceptWaveform(Rate, input);
        recognizer.Decode(stream);
        var raw = stream.Result.Text;
        var text = Regex.Replace(raw, @"<\|[^|]*\|>|[\r\n\0]", "").Trim();
        return text.Any(char.IsLetterOrDigit) ? text : "";
    }

    private void Finish()
    {
        // A user can press Stop immediately after a word. Pad the VAD tail in
        // memory, without waiting in real time or activating a second device.
        var zeros = new float[Frame];
        for (int i = 0; i < 32; i++) Detect(zeros, false);
        if (speaking)
        {
            detector.Flush();
            Detect(zeros, false);
        }
        if (previousLevel != 0) Console.WriteLine("LEVEL 0");
    }

    public void Dispose()
    {
        if (loading.IsCompletedSuccessfully) loading.Result.Dispose();
        detector.Dispose();
        audio.Clear();
    }
}
