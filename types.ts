
export enum LanguageCode {
  CHINESE = 'Chinese',
  JAPANESE = 'Japanese',
  ENGLISH = 'English'
}

export interface TranslationResult {
  language: string;
  text: string;
  pronunciation?: string;
}

export interface TranslationExample {
  category: string;
  original: string;
  translations: {
    [key: string]: string;
  };
}

export interface AIResponse {
  detectedLanguage: string;
  input: string;
  translations: TranslationResult[];
  examples: TranslationExample[];
}
