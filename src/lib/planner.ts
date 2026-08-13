export interface StudyDay {
  day: number;
  date: string;
  focus: string;
  tasks: string[];
  hours: number;
}

export interface StudyPlan {
  title: string;
  totalDays: number;
  totalHours: number;
  days: StudyDay[];
  tips: string[];
}

export function buildLocalPlan(examName: string, examDate: string, hoursPerDay: number, currentLevel: string): StudyPlan {
  const today = new Date();
  const exam = examDate ? new Date(examDate) : new Date(today.getTime() + 30 * 86400000);
  const totalDays = Math.max(1, Math.ceil((exam.getTime() - today.getTime()) / 86400000));
  const cappedDays = Math.min(totalDays, 90);

  const phases = currentLevel === 'Beginner'
    ? ['Foundations & core concepts', 'Building blocks & key formulas', 'Practice & worked examples', 'Review & weak spots', 'Mock tests & final revision']
    : currentLevel === 'Standard'
      ? ['Quick review of basics', 'Deep dive into key topics', 'Practice problems', 'Weak topic focus', 'Mock tests & revision']
      : ['Targeted review', 'Advanced problem solving', 'Speed practice', 'Edge cases & tricks', 'Full mock tests'];

  const days: StudyDay[] = [];
  for (let i = 0; i < cappedDays; i++) {
    const date = new Date(today.getTime() + i * 86400000);
    const phaseIndex = Math.min(Math.floor((i / cappedDays) * phases.length), phases.length - 1);
    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
    const hours = isWeekend ? Math.min(hoursPerDay + 1, 6) : hoursPerDay;
    days.push({
      day: i + 1,
      date: date.toISOString().slice(0, 10),
      focus: phases[phaseIndex],
      tasks: [
        `${phases[phaseIndex]} — session 1`,
        `${phases[phaseIndex]} — session 2`,
      ],
      hours,
    });
  }

  return {
    title: `${examName || 'Your exam'} — adaptive plan`,
    totalDays: cappedDays,
    totalHours: days.reduce((sum, d) => sum + d.hours, 0),
    days,
    tips: [
      'Take a 5-minute break every 25 minutes.',
      'Review yesterday\'s notes before starting today.',
      'Mix topics to improve retention.',
      'Sleep well before the exam — rest is part of prep.',
    ],
  };
}
