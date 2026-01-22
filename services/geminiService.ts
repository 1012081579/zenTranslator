
import { GoogleGenAI, Type } from "@google/genai";
import { AIResponse } from "../types";

export const translateText = async (text: string): Promise<AIResponse> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  
  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: `Translate: "${text}"`,
    config: {
      systemInstruction: `You are a high-speed translation engine. 
      1. Detect input language. 
      2. Always return results for Chinese, Japanese, and English.
      3. Provide pronunciation (IPA for EN, Hiragana for JP, Pinyin for CN).
      4. For the "translations" array: Japanese text MUST use "Kanji(Hiragana)" format for all Kanji.
      5. For the "examples" array: Japanese text MUST be plain text (NO furigana/hiragana brackets).
      6. Provide exactly 4 contextual examples. The categories MUST be in English: "Core Usage", "Creative Design", "Entrepreneurship", and "Business".
      7. Output strictly valid JSON.`,
      responseMimeType: "application/json",
      temperature: 0,
      thinkingConfig: { thinkingBudget: 0 },
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          detectedLanguage: { type: Type.STRING },
          translations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                language: { type: Type.STRING },
                text: { type: Type.STRING },
                pronunciation: { type: Type.STRING }
              },
              required: ['language', 'text']
            }
          },
          examples: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                original: { type: Type.STRING },
                translations: {
                  type: Type.OBJECT,
                  properties: {
                    Chinese: { type: Type.STRING },
                    Japanese: { type: Type.STRING },
                    English: { type: Type.STRING }
                  }
                }
              },
              required: ['category', 'original', 'translations']
            }
          }
        },
        required: ['translations', 'examples']
      }
    }
  });

  try {
    const result = JSON.parse(response.text || '{}');
    return result as AIResponse;
  } catch (error) {
    console.error("Failed to parse Gemini response:", error);
    throw new Error("Failed to process translation.");
  }
};
