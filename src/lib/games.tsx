import { useEffect, useMemo, useState } from 'react';

export function MemoryMatch() {
  const symbols = ['E', 'mc²', 'π', '∞', '√', 'Σ', 'λ', 'Δ'];
  const [cards] = useState(() => {
    const pairs = [...symbols, ...symbols];
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    return pairs.map((symbol, index) => ({ id: index, symbol, flipped: false, matched: false }));
  });
  const [flipped, setFlipped] = useState<number[]>([]);
  const [matched, setMatched] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);

  const allMatched = matched.length === cards.length;

  const flip = (id: number) => {
    if (flipped.length === 2 || flipped.includes(id) || matched.includes(id)) return;
    const next = [...flipped, id];
    setFlipped(next);
    if (next.length === 2) {
      setMoves((m) => m + 1);
      const [a, b] = next;
      if (cards[a].symbol === cards[b].symbol) {
        setTimeout(() => { setMatched((prev) => [...prev, a, b]); setFlipped([]); }, 500);
      } else {
        setTimeout(() => setFlipped([]), 900);
      }
    }
  };

  return (
    <div className="game-board">
      <div className="game-status">
        <span>Moves: {moves}</span>
        {allMatched ? <strong>Cleared in {moves} moves!</strong> : <span>Pairs: {matched.length / 2} / {symbols.length}</span>}
      </div>
      <div className="memory-grid">
        {cards.map((card) => {
          const isUp = flipped.includes(card.id) || matched.includes(card.id);
          return (
            <button key={card.id} className={`memory-card ${isUp ? 'flipped' : ''} ${matched.includes(card.id) ? 'matched' : ''}`} onClick={() => flip(card.id)}>
              {isUp ? card.symbol : '?'}
            </button>
          );
        })}
      </div>
      {allMatched && <div className="game-win">Nice work! Your memory is sharp.</div>}
    </div>
  );
}

const TRIVIA_BANK = [
  { q: 'What planet is known as the Red Planet?', a: ['Mars', 'Venus', 'Jupiter', 'Saturn'], correct: 0 },
  { q: 'What is the chemical symbol for water?', a: ['H2', 'O2', 'H2O', 'CO2'], correct: 2 },
  { q: 'What is 7 × 8?', a: ['54', '56', '64', '48'], correct: 1 },
  { q: 'Which gas do plants absorb from the air?', a: ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Hydrogen'], correct: 1 },
  { q: 'What is the largest organ in the human body?', a: ['Heart', 'Brain', 'Liver', 'Skin'], correct: 3 },
  { q: 'What is the speed of light in vacuum (approx)?', a: ['300,000 km/s', '150,000 km/s', '1,000 km/s', '3,000 km/s'], correct: 0 },
  { q: 'Who wrote the theory of general relativity?', a: ['Newton', 'Einstein', 'Bohr', 'Tesla'], correct: 1 },
  { q: 'What is the powerhouse of the cell?', a: ['Nucleus', 'Ribosome', 'Mitochondria', 'Golgi body'], correct: 2 },
];

export function QuickTrivia() {
  const [index, setIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);
  const question = TRIVIA_BANK[index];

  const pick = (i: number) => {
    if (picked !== null) return;
    setPicked(i);
    if (i === question.correct) setScore((s) => s + 1);
    setTimeout(() => {
      if (index + 1 < TRIVIA_BANK.length) { setIndex(index + 1); setPicked(null); }
      else setFinished(true);
    }, 900);
  };

  const restart = () => { setIndex(0); setScore(0); setPicked(null); setFinished(false); };

  if (finished) return <div className="game-board"><div className="game-win">You scored {score} / {TRIVIA_BANK.length}!{score >= 6 ? ' Great recall.' : ' Keep going.'}</div><button className="primary-button" onClick={restart}>Play again</button></div>;

  return (
    <div className="game-board">
      <div className="game-status"><span>Question {index + 1} / {TRIVIA_BANK.length}</span><strong>Score: {score}</strong></div>
      <div className="trivia-question">{question.q}</div>
      <div className="trivia-options">
        {question.a.map((option, i) => (
          <button key={option} className={`trivia-option ${picked === null ? '' : i === question.correct ? 'correct' : picked === i ? 'wrong' : 'dim'}`} onClick={() => pick(i)} disabled={picked !== null}>{option}</button>
        ))}
      </div>
    </div>
  );
}

export function PatternLab() {
  const [round, setRound] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);

  const puzzles = useMemo(() => {
    const generators = [
      () => { const start = 2 + Math.floor(Math.random() * 5); const step = 2 + Math.floor(Math.random() * 4); const seq = [start, start + step, start + step * 2, start + step * 3]; const answer = start + step * 4; const wrong = answer + step; return { seq, answer, options: [answer, wrong, answer - step, start] }; },
      () => { const start = 1 + Math.floor(Math.random() * 4); const seq = [start, start * 2, start * 4, start * 8]; const answer = start * 16; const wrong = start * 12; return { seq, answer, options: [answer, wrong, start * 14, start * 10] }; },
      () => { const a = 1 + Math.floor(Math.random() * 5); const b = a + 1; const seq = [a, b, a + b, a + b + 1]; const answer = (a + b) + (a + b + 1); const wrong = answer + 1; return { seq, answer, options: [answer, wrong, answer - 2, answer + 3] }; },
    ];
    return Array.from({ length: 5 }, () => generators[Math.floor(Math.random() * generators.length)]());
  }, [round]);

  const puzzle = puzzles[Math.min(round, puzzles.length - 1)];
  const finished = round >= puzzles.length;

  const pick = (val: number) => {
    if (picked !== null) return;
    setPicked(val);
    if (val === puzzle.answer) setScore((s) => s + 1);
    setTimeout(() => { setRound((r) => r + 1); setPicked(null); }, 700);
  };

  if (finished) return <div className="game-board"><div className="game-win">You scored {score} / {puzzles.length}!{score >= 4 ? ' Sharp pattern eye.' : ' Keep practicing.'}</div><button className="primary-button" onClick={() => { setRound(0); setScore(0); setPicked(null); }}>Play again</button></div>;

  return (
    <div className="game-board">
      <div className="game-status"><span>Round {round + 1} / {puzzles.length}</span><strong>Score: {score}</strong></div>
      <div className="pattern-prompt">What comes next?</div>
      <div className="pattern-sequence">{puzzle.seq.join(', ')}, ?</div>
      <div className="trivia-options">
        {puzzle.options.map((opt) => (
          <button key={opt} className={`trivia-option ${picked === null ? '' : opt === puzzle.answer ? 'correct' : picked === opt ? 'wrong' : 'dim'}`} onClick={() => pick(opt)} disabled={picked !== null}>{opt}</button>
        ))}
      </div>
    </div>
  );
}

export function WordPuzzle() {
  const words = ['photosynthesis', 'gravity', 'neutron', 'velocity', 'ecosystem', 'friction', 'mitosis', 'kinetic'];
  const [target] = useState(() => words[Math.floor(Math.random() * words.length)]);
  const [scrambled] = useState(() => target.split('').sort(() => Math.random() - 0.5).join(''));
  const [guess, setGuess] = useState('');
  const [solved, setSolved] = useState(false);
  const [attempts, setAttempts] = useState(0);

  const check = () => {
    setAttempts((a) => a + 1);
    if (guess.trim().toLowerCase() === target) setSolved(true);
  };

  return (
    <div className="game-board">
      <div className="game-status"><span>Attempts: {attempts}</span></div>
      <div className="pattern-prompt">Unscramble the word</div>
      <div className="pattern-sequence scrambled">{scrambled}</div>
      {solved ? (
        <div className="game-win">Solved! The word was "{target}".</div>
      ) : (
        <div className="word-input-row">
          <input className="word-input" value={guess} onChange={(e) => setGuess(e.target.value)} placeholder="Your answer" onKeyDown={(e) => e.key === 'Enter' && check()} />
          <button className="primary-button" onClick={check}>Check</button>
        </div>
      )}
    </div>
  );
}
