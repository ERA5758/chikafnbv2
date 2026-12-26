/**
 * @fileOverview Text-to-Speech Panggil Suara (26 Des 2026):
 * satu suara perempuan Bahasa Indonesia hangat yang konsisten
 * dari server — OpenAI gpt-4o-mini-tts voice coral speed 0,95
 * (src/lib/server/tts.ts, cache privat TTL 10 menit). API key
 * hanya env server OPENAI_API_KEY yang sudah ada.
 *
 * - convertTextToSpeech - Ubah teks menjadi audio yang bisa diputar.
 * - TextToSpeechInput - Tipe input convertTextToSpeech.
 * - TextToSpeechOutput - Tipe output convertTextToSpeech.
 */
import { ai } from '@/ai/genkit';
import { z } from 'genkit';
import { synthesizeTtsAudio } from '@/lib/server/tts';

export const TextToSpeechInputSchema = z.object({
  text: z.string().describe('The text to convert to speech.'),
  gender: z
    .enum(['male', 'female'])
    .optional()
    .describe('Diabaikan: suara Panggil Suara konsisten perempuan (coral).'),
});
export type TextToSpeechInput = z.infer<typeof TextToSpeechInputSchema>;

export const TextToSpeechOutputSchema = z.object({
  audioDataUri: z.string().describe('The generated audio as an MP3 Data URI.'),
  cacheHit: z.boolean().optional(),
});
export type TextToSpeechOutput = z.infer<typeof TextToSpeechOutputSchema>;

export const textToSpeechFlow = ai.defineFlow(
  {
    name: 'textToSpeechFlow',
    inputSchema: TextToSpeechInputSchema,
    outputSchema: TextToSpeechOutputSchema,
  },
  async ({ text }) => {
    const { audioDataUri, cacheHit } = await synthesizeTtsAudio(text);
    return { audioDataUri, cacheHit };
  }
);

export async function convertTextToSpeech(
  input: TextToSpeechInput
): Promise<TextToSpeechOutput> {
    return textToSpeechFlow(input);
}
