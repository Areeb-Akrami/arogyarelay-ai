export type VoiceCommandAction =
  | 'none'
  | 'send'
  | 'submit'
  | 'confirm_yes'
  | 'end_call'
  | 'repeat';

export interface ParsedVoiceCommand {
  action: VoiceCommandAction;
  cleanText: string;
}

const END_CALL_PATTERN =
  /^(?:please\s+)?(?:end call|stop call|hang up|end voice call|disconnect|stop listening|goodbye|bye bye|call band karo|band karo|कॉल बंद करो|ಕರೆ ನಿಲ್ಲಿಸು)[.!?,\s]*$/i;

const REPEAT_PATTERN =
  /^(?:please\s+)?(?:repeat|repeat that|say that again|say again|speak again|pardon|dubara bolo|phir se bolo|ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ)[.!?,\s]*$/i;

const CONFIRM_YES_PATTERN =
  /^(?:(?:yes|yeah|yup|ok|okay|sure|haan|ha|ji\s+haan)\s+)?(?:yes|yeah|yup|please|ok|okay|sure|confirm|go\s+ahead|do\s+it|submit|submit\s+it|yes\s+submit|yes\s+please|yes\s+report|report\s+it|log\s+it|haan|ha|ji\s+haan|theek\s+hai|thik\s+hai|kar\s+do|bhej\s+do|हाँ|हां|ठीक\s+है|ಹೌದು|ಸರಿ)[.!?,\s]*$/i;

const SUBMIT_PATTERN =
  /(?:^|\s)(?:(?:yes|ok|okay|please)\s+)?(?:submit(?:\s+(?:my|this|the))?\s+request|submit\s+form|submit\s+now|submit\s+it|confirm\s+(?:and\s+)?submit|confirm\s+request|report(?:\s+(?:my|this|the))?\s+request|log(?:\s+(?:my|this|the))?\s+request|report\s+it|file\s+(?:my\s+)?request|register\s+(?:my\s+)?request|request\s+bhejo|submit\s+kar(?:o|\s*do)|जमा\s*करें|सबमिट\s*करो|ಸಲ್ಲಿಸು)[.!?,\s]*$/i;

const SEND_PATTERN =
  /(?:^|\s)(?:please\s+)?(?:send it|send message|send this|send now|ok send|okay send|send|done speaking|over and out|bhejo|send karo|भेजो|ಕಳುಹಿಸು)[.!?,\s]*$/i;

/**
 * Detects spoken hands-free turn commands (e.g. "send", "submit request", "report it", "end call")
 * and strips trailing command words from the citizen's spoken message.
 */
export function parseVoiceCommand(rawText: string): ParsedVoiceCommand {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { action: 'none', cleanText: '' };
  }

  if (END_CALL_PATTERN.test(trimmed)) {
    return { action: 'end_call', cleanText: '' };
  }

  if (REPEAT_PATTERN.test(trimmed)) {
    return { action: 'repeat', cleanText: '' };
  }

  if (SUBMIT_PATTERN.test(trimmed)) {
    const cleanText = trimmed.replace(SUBMIT_PATTERN, '').replace(/[,.\s]+$/, '').trim();
    return { action: 'submit', cleanText };
  }

  if (CONFIRM_YES_PATTERN.test(trimmed)) {
    return { action: 'confirm_yes', cleanText: trimmed };
  }

  if (SEND_PATTERN.test(trimmed)) {
    const cleanText = trimmed.replace(SEND_PATTERN, '').replace(/[,.\s]+$/, '').trim();
    return { action: 'send', cleanText };
  }

  return { action: 'none', cleanText: trimmed };
}

/**
 * Cleans assistant text before sending to Web Speech TTS so markdown symbols,
 * raw URLs, or repeated punctuation are never spoken literally.
 */
export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>~]+/g, ' ')
    .replace(/\|/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}
