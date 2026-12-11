/** An email address anywhere in the text (10 Dec 2026, privacy: such terms never go into a URL). */
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i;
export const hasEmail = (text: string) => EMAIL.test(text);
