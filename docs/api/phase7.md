# Phase 7 voice interviews

Open **Live Interview**, start or resume a session, then select **Start voice mode**. The browser reads the current question, listens for an English answer, and displays live transcription. After about two seconds of detected silence, or when you select **Finish speaking**, the app submits the final transcript and reads the next question. On a graded coding turn, the app puts the transcript in the answer editor and waits for the program before submitting.

Select **Stop voice mode** to release the microphone and cancel playback. Pausing the session, leaving the interview, hiding the browser tab, and navigating away also stop capture. Text answers stay available throughout the interview.

## Consent and browser requirements

Grant `MICROPHONE_STREAMING` and `TRANSCRIPT_RETENTION` in **Candidate Profile**. Use a supported browser on localhost or HTTPS and allow its microphone permission. The app checks consent before listening and rechecks it on the server before saving a voice answer. Changing the browser or microphone permission can affect recognition. [Web Speech API speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)

The browser manages microphone audio streaming, voice activity detection, transcription, and speech playback. Depending on the browser, its recognition provider may process audio remotely. The app backend receives the final answer text and keeps it with other interview answers. It has no raw audio upload or recording storage. [Browser speech processing](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)

## API

- `GET /api/v1/interviews/sessions/:id/voice-access` returns `{ allowed, missingConsents }` for the candidate who owns the interview. The most recent account-wide or matching session consent applies for each type.
- Voice clients use the existing answer endpoint with `answerMode: "VOICE"`, the displayed turn ID, and the final transcript as `answerText`. Missing or revoked consent returns `403 VOICE_CONSENT_REQUIRED`. A replay of an already-recorded answer uses the original idempotency key and returns the stored interview state.
- The backend uses the existing turn engine, scoring, and reporting. Phase 7 requires no new migrations, server credentials, or Compose services.

## Verification

Run `npm test` for the speech adapter's playback, silence detection, transcript finalization, cancellation, and permission-error tests. Run `npm run test:integration --workspace=@interviewer/api` against the local services to check consent, access, revocation, and voice answer persistence. Check actual microphone and playback behavior on each browser intended for use.
