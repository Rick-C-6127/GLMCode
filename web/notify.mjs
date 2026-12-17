// Synthesize a short notification without fetching audio files.
export async function playNotice() {
  const context = new AudioContext()
  try {
    if (context.state === "suspended") await context.resume()
    const at = context.currentTime
    for (const [index, hz] of [620, 880].entries()) {
      const start = at + index * .095
      const tone = context.createOscillator(), envelope = context.createGain()
      tone.frequency.value = hz
      envelope.gain.setValueAtTime(.0001, start)
      envelope.gain.exponentialRampToValueAtTime(.06, start + .012)
      envelope.gain.exponentialRampToValueAtTime(.0001, start + .28)
      tone.connect(envelope).connect(context.destination)
      tone.start(start)
      tone.stop(start + .3)
    }
    await new Promise(resolve => setTimeout(resolve, 450))
  } finally {
    await context.close()
  }
}
