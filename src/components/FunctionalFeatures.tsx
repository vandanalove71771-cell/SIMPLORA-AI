import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { jsPDF } from 'jspdf';
import { ArrowUpRight, BookOpen, Brain, CalendarDays, Check, ChevronRight, Clock3, FileText, FolderOpen, Image as ImageIcon, Lightbulb, Mic, MoreHorizontal, PenLine, Play, Plus, Search, Send, Sparkles, Target, Upload, Volume2, VolumeX, X } from 'lucide-react';
import { askTutor, generateContent } from '@/lib/ai';
import { buildLocalPlan, type StudyPlan } from '@/lib/planner';
import { MemoryMatch, PatternLab, QuickTrivia, WordPuzzle } from '@/lib/games';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export type LibraryItem = { id: string; title: string; item_type: string; description: string; created_at: string; metadata?: Record<string, unknown> };
type SaveItem = (item: Omit<LibraryItem, 'id' | 'created_at'>) => Promise<void> | void;
type Notice = (message: string, kind?: 'success' | 'error' | 'info') => void;

type ResultState = { loading: boolean; error: string; setup: boolean };
const idleResult: ResultState = { loading: false, error: '', setup: false };

type SpeechRecognitionResultEvent = Event & { results: { [index: number]: { [index: number]: { transcript: string } } } };
type SpeechRecognitionInstance = { lang: string; interimResults: boolean; continuous: boolean; onresult: ((event: SpeechRecognitionResultEvent) => void) | null; onerror: (() => void) | null; onend: (() => void) | null; start: () => void; stop: () => void };
type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognition(): SpeechRecognitionConstructor | undefined {
  const browserWindow = window as Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
  return browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
}

function ResultMessage({ result, onDismiss }: { result: ResultState; onDismiss: () => void }) {
  if (!result.error) return null;
  return <div className={`result-message ${result.setup ? 'setup' : 'error'}`} role="alert"><span>{result.error}</span><button onClick={onDismiss} aria-label="Dismiss"><X size={14} /></button></div>;
}

function LoadingButton({ loading, children, onClick, type = 'button', className = 'primary-button' }: { loading: boolean; children: ReactNode; onClick?: () => void; type?: 'button' | 'submit'; className?: string }) {
  return <button className={className} type={type} onClick={onClick} disabled={loading}>{loading ? <><span className="spinner" />Working...</> : children}</button>;
}

async function readPdfText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const pdf = await getDocument({ data: buffer }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const text = await page.getTextContent();
    pages.push(text.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  return pages.join('\n').slice(0, 18000);
}

function readFile(file: File, onText: (text: string) => void, onError: (message: string) => void) {
  if (file.size > 25 * 1024 * 1024) { onError('That file is larger than 25 MB. Please choose a smaller file.'); return; }
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    readPdfText(file).then(onText).catch(() => onError('This PDF could not be read. Try an unlocked, text-based PDF.'));
    return;
  }
  if (file.type.startsWith('text/') || /\.txt$/i.test(file.name)) {
    const reader = new FileReader();
    reader.onload = () => onText(String(reader.result || '').slice(0, 18000));
    reader.onerror = () => onError('This text file could not be read.');
    reader.readAsText(file);
    return;
  }
  onText(`Uploaded file: ${file.name}. Image OCR requires an OCR provider connection.`);
}

export function FunctionalTutor({ onSave, onNotice }: { onSave: SaveItem; onNotice: Notice }) {
  const [question, setQuestion] = useState('');
  const [level, setLevel] = useState('Beginner');
  const [language, setLanguage] = useState('English');
  const [fileName, setFileName] = useState('');
  const [context, setContext] = useState('');
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState<ResultState>(idleResult);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const speakAnswer = () => {
    if (!answer || !('speechSynthesis' in window)) { onNotice('Voice playback is not supported in this browser.', 'info'); return; }
    if (speaking) { window.speechSynthesis.cancel(); setSpeaking(false); return; }
    const utterance = new SpeechSynthesisUtterance(answer);
    utterance.lang = language;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  const listenForQuestion = () => {
    const SpeechRecognition = getSpeechRecognition();
    if (!SpeechRecognition) { onNotice('Voice input is not supported in this browser. You can still type your question.', 'info'); return; }
    if (listening) { setListening(false); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = language;
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => { setQuestion((current) => `${current}${current ? ' ' : ''}${event.results[0][0].transcript}`); };
    recognition.onerror = () => { setListening(false); onNotice('I could not hear that. Please try again.', 'error'); };
    recognition.onend = () => setListening(false);
    setListening(true);
    recognition.start();
  };

  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    readFile(file, setContext, (message) => setResult({ loading: false, error: message, setup: false }));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!question.trim()) { setResult({ loading: false, error: 'Type a question before sending it.', setup: false }); return; }
    setResult({ loading: true, error: '', setup: false });
    const response = await askTutor(question.trim(), level, language, context);
    if (!response.ok) { setResult({ loading: false, error: response.error, setup: !!response.needsSetup }); return; }
    setAnswer(String(response.data.answer || 'No answer was returned.'));
    await onSave({ title: question.trim().slice(0, 60), item_type: 'chat', description: `${level} explanation${fileName ? ` · ${fileName}` : ''}`, metadata: { question, answer: response.data.answer } });
    setResult(idleResult);
  };

  return <div className="workspace-page"><div className="workspace-header"><div><div className="eyebrow">AI LEARNING COMPANION</div><h1>Ask anything. Understand everything.</h1><p>Bring your own material and learn at the level that feels right.</p></div><div className="status-pill"><span className="status-dot" /> Secure AI connection</div></div><div className="tutor-layout"><div className="tutor-chat"><div className="chat-toolbar"><div className="file-pill"><BookOpen size={16} /><span>{fileName || 'No material attached'}</span></div><span className="chat-language">{language}</span></div><div className={`chat-body ${answer ? 'has-answer' : ''}`}>{answer ? <div className="answer-block"><div className="answer-label"><Sparkles size={15} /> Simplora's explanation <button type="button" className="answer-voice" onClick={speakAnswer} aria-label={speaking ? 'Stop speaking' : 'Read answer aloud'}>{speaking ? <VolumeX size={15} /> : <Volume2 size={15} />}{speaking ? 'Stop' : 'Listen'}</button></div><div className="answer-copy">{answer.split('\n').map((line, index) => <p key={`${line}-${index}`}>{line || ' '}</p>)}</div></div> : <div className="chat-empty"><div className="chat-orb"><Brain size={26} /></div><h2>Make your first concept click.</h2><p>Upload a PDF, text file or note. Then ask a question in your own words.</p><div className="suggestion-row"><button type="button" onClick={() => setQuestion('Explain this like I am 10')}>Explain like I am 10 <ArrowUpRight size={14} /></button><button type="button" onClick={() => setQuestion('Give me a simple example')}>Give me an example <ArrowUpRight size={14} /></button></div></div>}</div><form className="chat-input" onSubmit={submit}><input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question about your material..." /><button type="button" className={listening ? 'voice-button listening' : 'voice-button'} onClick={listenForQuestion} aria-label={listening ? 'Stop listening' : 'Ask by voice'}>{listening ? <VolumeX size={17} /> : <Mic size={17} />}</button><LoadingButton loading={result.loading} type="submit" aria-label="Send question"><Send size={17} /></LoadingButton></form><ResultMessage result={result} onDismiss={() => setResult(idleResult)} /></div><aside className="tutor-side"><label className="upload-box"><input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" onChange={upload} /><Upload size={20} /><strong>{fileName ? 'Material attached' : 'Drop your material here'}</strong><span>PDF, text or image · up to 25 MB</span>{fileName && <small>{context ? 'Text extracted and ready' : 'Reading file...'}</small>}</label><div className="side-card"><div className="side-card-head"><span>Explanation level</span><Lightbulb size={16} /></div><div className="segmented">{['Very Easy', 'Beginner', 'Standard', 'Detailed', 'Expert'].map((item) => <button type="button" key={item} className={level === item ? 'selected' : ''} onClick={() => setLevel(item)}>{item}</button>)}</div><button className="simple-button" type="button" onClick={() => setLevel('Very Easy')}>Explain even simpler <Sparkles size={14} /></button><label className="language-select">Language<select value={language} onChange={(event) => setLanguage(event.target.value)}><option>English</option><option>Hindi</option><option>Spanish</option><option>French</option><option>German</option><option>Portuguese</option><option>Japanese</option><option>Korean</option><option>Chinese</option><option>Arabic</option><option>Russian</option></select></label></div></aside></div></div>;
}

export function FunctionalNotes({ onSave }: { onSave: SaveItem }) {
  const [style, setStyle] = useState('Study Buddy');
  const [format, setFormat] = useState('Summary');
  const [prompt, setPrompt] = useState('');
  const [content, setContent] = useState('');
  const [result, setResult] = useState<ResultState>(idleResult);
  const submit = async () => {
    if (!prompt.trim()) { setResult({ loading: false, error: 'Tell your notes what topic to cover.', setup: false }); return; }
    setResult({ loading: true, error: '', setup: false });
    const response = await generateContent('notes', { prompt, style, format });
    if (!response.ok) { setResult({ loading: false, error: response.error, setup: !!response.needsSetup }); return; }
    setContent(String(response.data.content || ''));
    await onSave({ title: prompt.trim().slice(0, 60), item_type: 'note', description: `${style} · ${format} notes`, metadata: { content: response.data.content, style, format } });
    setResult(idleResult);
  };
  return <div className="workspace-page"><div className="workspace-header"><div><div className="eyebrow">NOTEBOOK LAB</div><h1>Make knowledge feel handwritten.</h1><p>Create revision notes with personality, structure and room to think.</p></div><button className="secondary-button" onClick={() => { setPrompt(''); setContent(''); }}>New notes <Plus size={16} /></button></div><div className="notes-layout"><div className="note-preview">{content ? <div className="generated-note"><div className="paper-label">SIMPLORA NOTES <span>GENERATED</span></div>{content.split('\n').map((line, index) => line.startsWith('#') ? <h2 key={index}>{line.replace(/^#+\s*/, '')}</h2> : <p key={index}>{line || ' '}</p>)}</div> : <div className="paper"><div className="paper-label">SIMPLORA NOTES <span>PREVIEW</span></div><h2>The art of remembering</h2><p className="handwritten-copy">Your brain remembers <mark>meaning</mark> better than lists.</p><div className="note-highlight"><strong>YOUR NOTES WILL APPEAR HERE</strong><p>Choose a style, describe the topic and generate.</p></div><div className="paper-diagram"><div className="bubble">New idea</div><div className="connector">→</div><div className="bubble accent-bubble">Your world</div></div><div className="paper-lines" /></div>}</div><div className="tool-panel"><div className="panel-section"><div className="panel-label">WHAT SHOULD I MAKE NOTES ABOUT?</div><textarea className="notes-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="e.g. The water cycle for my science exam" /></div><div className="panel-section"><div className="panel-label">HANDWRITING STYLE</div>{['Study Buddy', 'Classic Notes', 'Soft Marker', 'Exam Sprint'].map((item, index) => <button type="button" key={item} className={`style-choice ${style === item ? 'chosen' : ''}`} onClick={() => setStyle(item)}><span className={`style-sample sample-${index}`}>Aa</span><span>{item}</span>{style === item && <Check size={15} />}</button>)}</div><div className="panel-section"><div className="panel-label">NOTE FORMAT</div><div className="format-grid">{['Summary', 'Revision', 'Formulas', 'Diagrams'].map((item) => <button type="button" key={item} className={`format-choice ${format === item ? 'selected' : ''}`} onClick={() => setFormat(item)}><PenLine size={16} />{item}</button>)}</div></div><LoadingButton loading={result.loading} onClick={submit} className="primary-button full">Generate my notes <ArrowUpRight size={16} /></LoadingButton><ResultMessage result={result} onDismiss={() => setResult(idleResult)} /></div></div></div>;
}

export function FunctionalStudio({
  type,
  onSave
}: {
  type: 'pdf' | 'image';
  onSave: SaveItem;
}) {
  const isPdf = type === 'pdf';

  const [fileName, setFileName] = useState('');
  const [source, setSource] = useState('');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('Educational');
  const [result, setResult] = useState<ResultState>(idleResult);
  const [imageUrl, setImageUrl] = useState('');
  const [content, setContent] = useState('');

  const [cover, setCover] = useState(true);
  const [contents, setContents] = useState(true);
  const [pageNumbers, setPageNumbers] = useState(true);
  const [diagrams, setDiagrams] = useState(true);
  const [formulas, setFormulas] = useState(true);
  const [showPreview, setShowPreview] = useState(false);

  const [pages, setPages] = useState<string[]>([]);

  /*
   * IMPORTANT:
   * Every new upload completely replaces the previous source.
   */
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) return;

    // Clear everything from the previous upload first.
    setSource('');
    setContent('');
    setPages([]);
    setImageUrl('');
    setShowPreview(false);
    setResult(idleResult);

    // Show the new filename immediately.
    setFileName(file.name);

    try {
      if (file.size > 25 * 1024 * 1024) {
        setFileName('');
        setResult({
          loading: false,
          error:
            'That file is larger than 25 MB. Please choose a smaller file.',
          setup: false
        });

        event.target.value = '';
        return;
      }

      /*
       * PDF / TXT extraction.
       *
       * We await the extraction here so the state cannot
       * accidentally use the previous PDF.
       */
      if (
        file.type === 'application/pdf' ||
        file.name.toLowerCase().endsWith('.pdf')
      ) {
        const extractedText = await readPdfText(file);

        if (!extractedText.trim()) {
          setFileName('');
          setResult({
            loading: false,
            error:
              'This PDF contains no readable text. Try a text-based PDF.',
            setup: false
          });

          event.target.value = '';
          return;
        }

        setSource(extractedText);

        setResult({
          loading: false,
          error: '',
          setup: false
        });

        /*
         * Reset the input so selecting the same file again
         * will trigger onChange.
         */
        event.target.value = '';

        return;
      }

      /*
       * TXT files.
       */
      if (
        file.type.startsWith('text/') ||
        /\.txt$/i.test(file.name)
      ) {
        const text = await file.text();
        const extractedText = text.slice(0, 18000);

        if (!extractedText.trim()) {
          setFileName('');
          setResult({
            loading: false,
            error: 'This text file is empty.',
            setup: false
          });

          event.target.value = '';
          return;
        }

        setSource(extractedText);

        setResult({
          loading: false,
          error: '',
          setup: false
        });

        event.target.value = '';

        return;
      }

      /*
       * Image upload.
       */
      if (file.type.startsWith('image/')) {
        setSource(`Uploaded image: ${file.name}`);

        setResult({
          loading: false,
          error: '',
          setup: false
        });

        event.target.value = '';

        return;
      }

      setFileName('');

      setResult({
        loading: false,
        error:
          'Unsupported file type. Please upload a PDF, TXT, PNG or JPG file.',
        setup: false
      });

      event.target.value = '';
    } catch (error) {
      console.error('File upload error:', error);

      setFileName('');
      setSource('');

      setResult({
        loading: false,
        error:
          'This file could not be read. Please try another file.',
        setup: false
      });

      event.target.value = '';
    }
  };

  const splitIntoPages = (text: string) => {
    const clean = text
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const resultPages: string[] = [];
    let current = '';

    clean.forEach((line) => {
      const next = current
        ? `${current}\n${line}`
        : line;

      if (next.length > 1800) {
        if (current) {
          resultPages.push(current);
        }

        current = line;
      } else {
        current = next;
      }
    });

    if (current) {
      resultPages.push(current);
    }

    return resultPages.length
      ? resultPages
      : ['No content generated yet.'];
  };

  const generate = async () => {
    const cleanPrompt = prompt.trim();
    const cleanSource = source.trim();

    if (!cleanPrompt && !cleanSource) {
      setResult({
        loading: false,
        error: `Add a ${
          isPdf ? 'topic or source file' : 'visual prompt'
        } first.`,
        setup: false
      });

      return;
    }

    setResult({
      loading: true,
      error: '',
      setup: false
    });

    /*
     * IMPORTANT:
     *
     * If a PDF was uploaded, ALWAYS send that PDF's
     * extracted text to Gemini.
     *
     * The uploaded material is explicitly marked as
     * PRIMARY SOURCE so the AI does not accidentally
     * use an older document.
     */
    let generationPrompt = cleanPrompt;

    if (isPdf && cleanSource) {
      generationPrompt = `
PRIMARY SOURCE — USE ONLY THIS UPLOADED DOCUMENT:

${cleanSource.slice(0, 18000)}

USER'S REQUEST:

${cleanPrompt || 'Create useful study material from this document.'}

IMPORTANT:
- Use the uploaded document above as the primary and only source.
- Do NOT use information from any previously uploaded document.
- Do NOT assume the user wants the previous file.
- Transform THIS uploaded document according to the user's request.
- Preserve important facts from THIS document.
`;
    }

    if (isPdf && !cleanSource && cleanPrompt) {
      generationPrompt = cleanPrompt;
    }

    try {
      const response = await generateContent(
        isPdf ? 'pdf' : 'image',
        {
          prompt: generationPrompt,
          style
        }
      );

      if (!response.ok) {
        setResult({
          loading: false,
          error: response.error,
          setup: !!response.needsSetup
        });

        return;
      }

      if (isPdf) {
        const generated = String(
          response.data.content || ''
        );

        setContent(generated);
        setPages(splitIntoPages(generated));
      } else {
        setImageUrl(
          String(response.data.imageUrl || '')
        );
      }

      await onSave({
        title:
          cleanPrompt.slice(0, 60) ||
          fileName ||
          (isPdf
            ? 'Generated PDF'
            : 'Generated image'),

        item_type: isPdf ? 'pdf' : 'image',

        description: `${style} · generated`,

        metadata: {
          content: response.data.content,
          imageUrl: response.data.imageUrl,
          source: fileName,

          /*
           * Save a small source marker so the library
           * knows which uploaded file created this result.
           */
          sourceFileName: fileName
        }
      });

      setResult(idleResult);
    } catch (error) {
      console.error('Generation error:', error);

      setResult({
        loading: false,
        error:
          'Something went wrong while generating your content. Please try again.',
        setup: false
      });
    }
  };

  const movePage = (
    index: number,
    direction: 'up' | 'down'
  ) => {
    const next = [...pages];

    if (direction === 'up' && index > 0) {
      [next[index - 1], next[index]] = [
        next[index],
        next[index - 1]
      ];
    }

    if (
      direction === 'down' &&
      index < next.length - 1
    ) {
      [next[index], next[index + 1]] = [
        next[index + 1],
        next[index]
      ];
    }

    setPages(next);
  };

  const downloadPdf = () => {
    if (!content && pages.length === 0) {
      setResult({
        loading: false,
        error: 'Generate your document first.',
        setup: false
      });

      return;
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const margin = 18;
    const pageWidth = 210;
    const pageHeight = 297;
    const usableWidth =
      pageWidth - margin * 2;

    const addPageNumber = (page: number) => {
      if (!pageNumbers) return;

      pdf.setFontSize(9);

      pdf.text(
        `Page ${page}`,
        pageWidth / 2,
        pageHeight - 8,
        {
          align: 'center'
        }
      );
    };

    let currentPage = 1;

    if (cover) {
      pdf.setFontSize(25);

      pdf.text(
        'Simplora AI',
        pageWidth / 2,
        75,
        {
          align: 'center'
        }
      );

      pdf.setFontSize(18);

      pdf.text(
        prompt.trim().slice(0, 70) ||
          'Study Document',
        pageWidth / 2,
        100,
        {
          align: 'center',
          maxWidth: usableWidth
        }
      );

      pdf.setFontSize(11);

      pdf.text(
        'Created with Simplora AI',
        pageWidth / 2,
        120,
        {
          align: 'center'
        }
      );

      addPageNumber(currentPage);
      currentPage++;
    }

    if (contents) {
      pdf.addPage();

      pdf.setFontSize(18);

      pdf.text(
        'Contents',
        margin,
        25
      );

      pdf.setFontSize(11);

      pages.forEach((_, index) => {
        pdf.text(
          `Section ${index + 1}`,
          margin,
          40 + index * 8
        );
      });

      addPageNumber(currentPage);
      currentPage++;
    }

    pages.forEach(
      (pageText, pageIndex) => {
        pdf.addPage();

        let y = 25;

        pdf.setFontSize(15);

        const lines =
          pdf.splitTextToSize(
            pageText,
            usableWidth
          );

        lines.forEach(
          (line: string) => {
            if (
              y >
              pageHeight - 20
            ) {
              addPageNumber(
                currentPage
              );

              currentPage++;

              pdf.addPage();

              y = 25;
            }

            pdf.text(
              line,
              margin,
              y
            );

            y += 6;
          }
        );

        if (
          diagrams &&
          pageIndex === 0
        ) {
          y += 6;

          if (
            y <
            pageHeight - 35
          ) {
            pdf.setFontSize(12);

            pdf.text(
              'Diagram / Visual Aid',
              margin,
              y
            );

            pdf.setFontSize(9);

            pdf.text(
              'Use a labelled diagram or visual representation for this concept.',
              margin,
              y + 7
            );
          }
        }

        if (
          formulas &&
          pageIndex === 0
        ) {
          y += 20;

          if (
            y <
            pageHeight - 25
          ) {
            pdf.setFontSize(12);

            pdf.text(
              'Formulas',
              margin,
              y
            );

            pdf.setFontSize(9);

            pdf.text(
              'Important formulas from the generated study material.',
              margin,
              y + 7
            );
          }
        }

        addPageNumber(
          currentPage
        );

        currentPage++;
      }
    );

    const safeName =
      (
        prompt.trim() ||
        'simplora-study-document'
      )
        .replace(
          /[^a-z0-9]+/gi,
          '-'
        )
        .replace(
          /^-|-$/g,
          ''
        )
        .toLowerCase();

    pdf.save(
      `${
        safeName ||
        'simplora-study-document'
      }.pdf`
    );
  };

  return (
    <div className="workspace-page">
      <div className="workspace-header">
        <div>
          <div className="eyebrow">
            {isPdf
              ? 'DOCUMENT WORKSHOP'
              : 'VISUAL THINKING'}
          </div>

          <h1>
            {isPdf
              ? 'Your ideas, beautifully packaged.'
              : 'Give your ideas a visual language.'}
          </h1>

          <p>
            {isPdf
              ? 'Build clean, useful PDFs from the material you are learning.'
              : 'Generate diagrams, infographics and study visuals that make recall easier.'}
          </p>
        </div>

        <button
          className="secondary-button"
          onClick={() => {
            setPrompt('');
            setSource('');
            setFileName('');
            setContent('');
            setImageUrl('');
            setPages([]);
            setShowPreview(false);
            setResult(idleResult);
          }}
        >
          New project <Plus size={16} />
        </button>
      </div>

      <div className="studio-grid">
        <div className="studio-main">
          <div className="studio-drop">
            <div className="drop-icon">
              {isPdf ? (
                <FileText size={26} />
              ) : (
                <ImageIcon size={26} />
              )}
            </div>

            <h2>
              {fileName ||
                'Start with your source material'}
            </h2>

            <p>
              Drop a file here, or describe what you
              want to create.
            </p>

            <label className="secondary-button upload-button">
              <Upload size={16} />

              Upload{' '}
              {isPdf
                ? 'PDF or text'
                : 'an image'}

              <input
                type="file"
                accept={
                  isPdf
                    ? '.pdf,.txt'
                    : '.png,.jpg,.jpeg'
                }
                onChange={upload}
              />
            </label>

            <span>
              Up to 25 MB · files stay in your workspace
            </span>

            {isPdf && source && (
              <small
                style={{
                  display: 'block',
                  marginTop: 8,
                  opacity: 0.75
                }}
              >
                ✓ New document loaded and ready
              </small>
            )}
          </div>

          <label className="studio-prompt-label">
            {isPdf
              ? 'Describe your document'
              : 'Describe your visual'}

            <textarea
              className="studio-prompt"
              value={prompt}
              onChange={(event) =>
                setPrompt(
                  event.target.value
                )
              }
              placeholder={
                isPdf
                  ? 'e.g. Turn this into short bullet-point revision notes'
                  : 'e.g. A labelled diagram of the water cycle for high school'
              }
            />
          </label>

          {isPdf && content && (
            <div className="generated-content">
              {content
                .split('\n')
                .map(
                  (line, index) =>
                    line.startsWith('#') ? (
                      <h3 key={index}>
                        {line.replace(
                          /^#+\s*/,
                          ''
                        )}
                      </h3>
                    ) : (
                      <p key={index}>
                        {line || ' '}
                      </p>
                    )
                )}
            </div>
          )}

          {!isPdf && imageUrl && (
            <div className="studio-result">
              <img
                src={imageUrl}
                alt={
                  prompt ||
                  'Generated educational visual'
                }
              />
            </div>
          )}

          {isPdf && content && (
            <div
              style={{
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
                marginTop: 16
              }}
            >
              <button
                type="button"
                className="primary-button"
                onClick={downloadPdf}
              >
                Download PDF
              </button>

              <button
                type="button"
                className="secondary-button"
                onClick={() =>
                  setShowPreview(
                    !showPreview
                  )
                }
              >
                {showPreview
                  ? 'Hide preview'
                  : 'Preview PDF'}
              </button>
            </div>
          )}

          {isPdf &&
            showPreview &&
            pages.length > 0 && (
              <div
                className="studio-result"
                style={{
                  marginTop: 16
                }}
              >
                <h3>
                  PDF Preview & Rearrange
                </h3>

                {pages.map(
                  (page, index) => (
                    <div
                      key={`${page.slice(
                        0,
                        20
                      )}-${index}`}
                      style={{
                        padding: 14,
                        marginBottom: 10,
                        border:
                          '1px solid rgba(255,255,255,0.12)',
                        borderRadius: 12
                      }}
                    >
                      <strong>
                        Page {index + 1}
                      </strong>

                      <p>
                        {page.slice(
                          0,
                          250
                        )}

                        {page.length >
                        250
                          ? '...'
                          : ''}
                      </p>

                      <div
                        style={{
                          display:
                            'flex',
                          gap: 8
                        }}
                      >
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={
                            index ===
                            0
                          }
                          onClick={() =>
                            movePage(
                              index,
                              'up'
                            )
                          }
                        >
                          ↑ Move up
                        </button>

                        <button
                          type="button"
                          className="secondary-button"
                          disabled={
                            index ===
                            pages.length -
                              1
                          }
                          onClick={() =>
                            movePage(
                              index,
                              'down'
                            )
                          }
                        >
                          ↓ Move down
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            )}

          <LoadingButton
            loading={
              result.loading
            }
            onClick={generate}
            className="primary-button full"
          >
            {isPdf
              ? 'Generate detailed PDF content'
              : 'Generate image'}

            <ArrowUpRight size={16} />
          </LoadingButton>

          <ResultMessage
            result={result}
            onDismiss={() =>
              setResult(
                idleResult
              )
            }
          />
        </div>

        <aside className="studio-side">
          <div className="side-card">
            <div className="side-card-head">
              <span>
                {isPdf
                  ? 'PDF toolkit'
                  : 'Image styles'}
              </span>

              <MoreHorizontal size={16} />
            </div>

            {isPdf ? (
              <>
                <button
                  type="button"
                  className="tool-row tool-row-button"
                  onClick={() =>
                    setCover(
                      !cover
                    )
                  }
                >
                  <span
                    className={`tool-check ${
                      cover
                        ? 'on'
                        : ''
                    }`}
                  >
                    {cover && (
                      <Check size={12} />
                    )}
                  </span>

                  Cover & contents
                  <ChevronRight
                    size={14}
                  />
                </button>

                <button
                  type="button"
                  className="tool-row tool-row-button"
                  onClick={() =>
                    setPageNumbers(
                      !pageNumbers
                    )
                  }
                >
                  <span
                    className={`tool-check ${
                      pageNumbers
                        ? 'on'
                        : ''
                    }`}
                  >
                    {pageNumbers && (
                      <Check size={12} />
                    )}
                  </span>

                  Page numbers
                  <ChevronRight
                    size={14}
                  />
                </button>

                <button
                  type="button"
                  className="tool-row tool-row-button"
                  onClick={() =>
                    setDiagrams(
                      !diagrams
                    )
                  }
                >
                  <span
                    className={`tool-check ${
                      diagrams
                        ? 'on'
                        : ''
                    }`}
                  >
                    {diagrams && (
                      <Check size={12} />
                    )}
                  </span>

                  Diagrams & formulas
                  <ChevronRight
                    size={14}
                  />
                </button>

                <button
                  type="button"
                  className="tool-row tool-row-button"
                  onClick={() =>
                    setShowPreview(
                      true
                    )
                  }
                >
                  <span
                    className={`tool-check ${
                      showPreview
                        ? 'on'
                        : ''
                    }`}
                  >
                    {showPreview && (
                      <Check size={12} />
                    )}
                  </span>

                  Preview & rearrange
                  <ChevronRight
                    size={14}
                  />
                </button>
              </>
            ) : (
              [
                'Realistic',
                '3D',
                'Anime',
                'Watercolor',
                'Cinematic',
                'Educational'
              ].map(
                (item) => (
                  <button
                    type="button"
                    className={`tool-row tool-row-button ${
                      style ===
                      item
                        ? 'selected-tool'
                        : ''
                    }`}
                    key={item}
                    onClick={() =>
                      setStyle(
                        item
                      )
                    }
                  >
                    <span
                      className={`tool-check ${
                        style ===
                        item
                          ? 'on'
                          : ''
                      }`}
                    >
                      {style ===
                        item && (
                        <Check size={12} />
                      )}
                    </span>

                    {item}

                    <ChevronRight
                      size={14}
                    />
                  </button>
                )
              )
            )}
          </div>

          {isPdf && (
            <div className="pro-tip">
              <Sparkles size={16} />

              <p>
                <strong>
                  PDF limit
                </strong>
                <br />
                Text is extracted from
                your upload before
                generation. Free
                exports support up to
                15 pages.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}          
export function FunctionalExam({ onNavigate }: { onNavigate: (view: 'planner') => void }) {
  const [exam, setExam] = useState('');
  const [subject, setSubject] = useState('');
  const [result, setResult] = useState<ResultState>(idleResult);
  const [content, setContent] = useState('');
  const generate = async () => {
    if (!exam.trim() || !subject.trim()) { setResult({ loading: false, error: 'Enter an exam and subject first.', setup: false }); return; }
    setResult({ loading: true, error: '', setup: false });
    const response = await generateContent('exam', { prompt: `${exam} — ${subject}` });
    if (!response.ok) { setResult({ loading: false, error: response.error, setup: !!response.needsSetup }); return; }
    setContent(String(response.data.content || '')); setResult(idleResult);
  };
  return <div className="workspace-page"><div className="workspace-header"><div><div className="eyebrow">EXAM COMMAND CENTER</div><h1>Study with the finish line in sight.</h1><p>Generate exam-focused content. AI recommendations are clearly labelled.</p></div><span className="verified-pill"><Check size={13} /> Sources clearly labelled</span></div><div className="exam-setup"><div className="exam-fields"><label>Exam<input value={exam} onChange={(event) => setExam(event.target.value)} placeholder="e.g. GCSE" /></label><label>Subject<input value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="e.g. Biology" /></label><LoadingButton loading={result.loading} onClick={generate}>Generate prep guide <Sparkles size={15} /></LoadingButton><button className="secondary-button" onClick={() => onNavigate('planner')}>Build study plan <CalendarDays size={15} /></button></div>{content ? <div className="generated-content exam-content"><div className="ai-label">AI RECOMMENDED</div>{content.split('\n').map((line, index) => line.startsWith('#') ? <h3 key={index}>{line.replace(/^#+\s*/, '')}</h3> : <p key={index}>{line || ' '}</p>)}</div> : <div className="exam-hero"><div><span className="exam-tag">YOUR NEXT MISSION</span><h2>Crack your next exam with a plan that adapts.</h2><p>Enter your exam and subject above to generate an actual prep guide.</p></div><Target size={110} strokeWidth={1} /></div>}<ResultMessage result={result} onDismiss={() => setResult(idleResult)} /></div></div>;
}

                export function FunctionalPlanner({ onSave }: { onSave: SaveItem }) {
  const [examName, setExamName] = useState('');
  const [subject, setSubject] = useState('');
  const [date, setDate] = useState('');
  const [hours, setHours] = useState('2');
  const [level, setLevel] = useState('Beginner');

  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [result, setResult] = useState<ResultState>(idleResult);
  const [usingAi, setUsingAi] = useState(false);

  const generate = async (event?: FormEvent) => {
    event?.preventDefault();

    const exam = examName.trim();
    const sub = subject.trim();
    const examDate = date.trim();

    console.log('PLANNER VALUES:', {
      exam,
      sub,
      examDate,
      hours,
      level,
    });

    if (!exam) {
      setResult({
        loading: false,
        error: 'Please enter the exam name.',
        setup: false,
      });
      return;
    }

    if (!sub) {
      setResult({
        loading: false,
        error: 'Please enter the subject.',
        setup: false,
      });
      return;
    }

    if (!examDate) {
      setResult({
        loading: false,
        error: 'Please select the exam date.',
        setup: false,
      });
      return;
    }

    setResult({
      loading: true,
      error: '',
      setup: false,
    });

    try {
      const ai = await generateContent('plan', {
        subject: `${exam}: ${sub}`,
        examDate,
        hoursPerDay: Number(hours),
        level,
      });

      if (ai.ok && ai.data.plan) {
        setPlan(ai.data.plan as StudyPlan);
        setUsingAi(true);
        setResult(idleResult);
        return;
      }

      /*
       * If AI is unavailable, automatically create
       * the study plan locally.
       */
      if (!ai.ok && ai.needsSetup) {
        const localPlan = buildLocalPlan(
          `${exam}: ${sub}`,
          examDate,
          Number(hours),
          level
        );

        setPlan(localPlan);
        setUsingAi(false);

        setResult({
          loading: false,
          error:
            'AI planner is unavailable, so Simplora created an adaptive schedule locally using your exam date, study hours and level.',
          setup: true,
        });

        return;
      }

      if (!ai.ok) {
        setResult({
          loading: false,
          error: ai.error,
          setup: false,
        });

        return;
      }

      setResult(idleResult);
    } catch (error) {
      console.error('PLANNER ERROR:', error);

      /*
       * Even if the AI request fails, give the user
       * a working local study plan instead of stopping.
       */
      try {
        const localPlan = buildLocalPlan(
          `${exam}: ${sub}`,
          examDate,
          Number(hours),
          level
        );

        setPlan(localPlan);
        setUsingAi(false);

        setResult({
          loading: false,
          error:
            'AI planner could not respond, so Simplora created your study plan locally.',
          setup: true,
        });
      } catch (localError) {
        console.error(
          'LOCAL PLANNER ERROR:',
          localError
        );

        setResult({
          loading: false,
          error:
            'Could not create the study plan. Please check your exam date and try again.',
          setup: false,
        });
      }
    }
  };

  const save = async () => {
    if (!plan) return;

    await onSave({
      title: plan.title,
      item_type: 'study_plan',
      description: `${plan.totalDays} days · ${plan.totalHours} hours · ${
        usingAi ? 'AI generated' : 'adaptive schedule'
      }`,
      metadata: {
        plan,
        examName,
        subject,
        date,
        hours,
        level,
      },
    });

    setResult({
      loading: false,
      error: '',
      setup: false,
    });
  };

  const today = new Date();
  const todayString =
    today.getFullYear() +
    '-' +
    String(today.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(today.getDate()).padStart(2, '0');

  return (
    <div className="workspace-page">
      <div className="workspace-header">
        <div>
          <div className="eyebrow">
            ADAPTIVE PLANNER
          </div>

          <h1>
            A plan you can actually keep.
          </h1>

          <p>
            Set your exam date and available time.
            Your schedule updates around the time
            you have.
          </p>
        </div>
      </div>

      <div className="planner-layout">
        <form
          className="planner-form"
          onSubmit={generate}
        >
          <label>
            What are you preparing for?

            <input
              type="text"
              value={examName}
              onChange={(event) =>
                setExamName(event.target.value)
              }
              placeholder="e.g. CBSE Class 12 Board Exam"
              autoComplete="off"
            />
          </label>

          <label>
            Subject

            <input
              type="text"
              value={subject}
              onChange={(event) =>
                setSubject(event.target.value)
              }
              placeholder="e.g. Physics"
              autoComplete="off"
            />
          </label>

          <label>
            Exam date

            <input
              type="date"
              value={date}
              min={todayString}
              onChange={(event) => {
                const selectedDate =
                  event.target.value;

                console.log(
                  'SELECTED EXAM DATE:',
                  selectedDate
                );

                setDate(selectedDate);
              }}
            />
          </label>

          <label>
            Hours available per day

            <select
              value={hours}
              onChange={(event) =>
                setHours(event.target.value)
              }
            >
              <option value="1">
                1 hour
              </option>

              <option value="2">
                2 hours
              </option>

              <option value="3">
                3 hours
              </option>

              <option value="4">
                4+ hours
              </option>
            </select>
          </label>

          <label>
            Current level

            <select
              value={level}
              onChange={(event) =>
                setLevel(event.target.value)
              }
            >
              <option value="Beginner">
                Beginner
              </option>

              <option value="Standard">
                Standard
              </option>

              <option value="Confident">
                Confident
              </option>
            </select>
          </label>

          <LoadingButton
            loading={result.loading}
            type="submit"
            className="primary-button full"
          >
            Create my plan
            <ArrowUpRight size={16} />
          </LoadingButton>

          <ResultMessage
            result={result}
            onDismiss={() =>
              setResult(idleResult)
            }
          />
        </form>

        <div className="plan-preview">
          {plan ? (
            <>
              <div className="preview-top">
                <div>
                  <span className="eyebrow">
                    {usingAi
                      ? 'AI GENERATED'
                      : 'ADAPTIVE SCHEDULE'}
                  </span>

                  <h2>
                    {plan.title}
                  </h2>
                </div>

                <CalendarDays size={25} />
              </div>

              <div className="plan-summary">
                <strong>
                  {plan.totalDays}
                </strong>

                <span>days</span>

                <strong>
                  {plan.totalHours}
                </strong>

                <span>hours</span>
              </div>

              <div className="plan-days">
                {plan.days
                  .slice(0, 14)
                  .map((day) => (
                    <div
                      className="plan-day"
                      key={day.day}
                    >
                      <span>
                        DAY {day.day}
                      </span>

                      <strong>
                        {day.focus}
                      </strong>

                      <small>
                        {day.hours}h ·{' '}
                        {day.tasks.join(
                          ' · '
                        )}
                      </small>
                    </div>
                  ))}
              </div>

              <button
                type="button"
                className="secondary-button full"
                onClick={save}
              >
                <BookOpen size={15} />
                Save this plan
              </button>
            </>
          ) : (
            <>
              <div className="preview-top">
                <div>
                  <span className="eyebrow">
                    PLAN PREVIEW
                  </span>

                  <h2>
                    Your study rhythm
                  </h2>
                </div>

                <CalendarDays size={25} />
              </div>

              <div className="week-row">
                <span>MON</span>
                <span>TUE</span>
                <span>WED</span>
                <span>THU</span>
                <span>FRI</span>
                <span>SAT</span>
                <span>SUN</span>
              </div>

              <div className="progress-bar">
                <span />
              </div>

              <p className="muted">
                Your personalized plan
                appears here after you
                add an exam.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
} export function FunctionalLibrary({
  items,
  onDelete,
}: {
  items: LibraryItem[];
  onDelete?: (id: string) => void;
}) {
  const [search, setSearch] = useState('');

  const filteredItems = items.filter((item) =>
    `${item.title} ${item.description} ${item.item_type}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  return (
    <div className="workspace-page">
      <div className="workspace-header">
        <div>
          <div className="eyebrow">YOUR LIBRARY</div>
          <h1>Your saved learning space.</h1>
          <p>Find your notes, PDFs, chats and study plans in one place.</p>
        </div>
      </div>

      <div className="library-toolbar">
        <div className="search-box">
          <Search size={17} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search your library..."
          />
        </div>
      </div>

      {filteredItems.length > 0 ? (
        <div className="library-grid">
          {filteredItems.map((item) => (
            <div className="library-card" key={item.id}>
              <div className="library-card-top">
                <div className="action-icon mint">
                  {item.item_type === 'chat' ? (
                    <Brain size={20} />
                  ) : item.item_type === 'pdf' ? (
                    <FileText size={20} />
                  ) : item.item_type === 'study_plan' ? (
                    <CalendarDays size={20} />
                  ) : (
                    <BookOpen size={20} />
                  )}
                </div>

                {onDelete && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onDelete(item.id)}
                    aria-label="Delete item"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              <h3>{item.title}</h3>

              <p>{item.description}</p>

              <small>
                {new Date(item.created_at).toLocaleDateString()}
              </small>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <FolderOpen size={32} />
          <h2>No saved items yet.</h2>
          <p>
            Your generated notes, PDFs, chats and study plans will appear here.
          </p>
        </div>
      )}
    </div>
  );
}
     
export function FunctionalGames() {
  const [active, setActive] = useState('');
  const games = [{ id: 'memory', icon: Brain, title: 'Memory match', detail: 'Train recall, one pair at a time.', color: 'mint' }, { id: 'trivia', icon: Lightbulb, title: 'Quick trivia', detail: 'Tiny questions, big confidence.', color: 'yellow' }, { id: 'pattern', icon: Target, title: 'Pattern lab', detail: 'Spot the next move.', color: 'blue' }, { id: 'word', icon: PenLine, title: 'Word puzzle', detail: 'Make language work for you.', color: 'peach' }];
  return <div className="workspace-page"><div className="workspace-header"><div><div className="eyebrow">BREAK TIME, BUT MAKE IT SMART</div><h1>Learn sideways.</h1><p>Small games for the moments when your brain needs a different angle.</p></div></div>{active ? <div className="active-game"><button className="text-button" onClick={() => setActive('')}><ChevronRight size={15} style={{ transform: 'rotate(180deg)' }} /> Back to games</button>{active === 'memory' && <MemoryMatch />}{active === 'trivia' && <QuickTrivia />}{active === 'pattern' && <PatternLab />}{active === 'word' && <WordPuzzle />}</div> : <><div className="game-grid">{games.map(({ id, icon: Icon, title, detail, color }) => <button className="game-card" key={id} onClick={() => setActive(id)}><div className={`action-icon ${color}`}><Icon size={22} /></div><h3>{title}</h3><p>{detail}</p><span className="play-button"><Play size={15} fill="currentColor" /></span></button>)}</div><div className="offline-banner"><Clock3 size={18} /><div><strong>Playable without an AI connection</strong><p>These study games run in your browser and need no external service.</p></div></div></>}</div>;
}
