import { useId, useState } from "react";
import { ActionIcon, Button, Group, SimpleGrid, Stack, Text } from "@mantine/core";
import { IconChevronDown, IconChevronUp, IconMinus, IconPlus } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

export interface Score { left: number; right: number }

/** Most games one side can win in a match (best of three). */
export const MAX_WINS = 2;

/** 0–2 per side, never 2-2. */
export function isValidScore(left: number, right: number): boolean {
  const inRange = (n: number) => Number.isInteger(n) && n >= 0 && n <= MAX_WINS;
  return inRange(left) && inRange(right) && !(left === MAX_WINS && right === MAX_WINS);
}

/** The usual results, one column per side that wins. */
const LEFT_WINS: Score[] = [{ left: 2, right: 0 }, { left: 2, right: 1 }];
const RIGHT_WINS: Score[] = [{ left: 0, right: 2 }, { left: 1, right: 2 }];

const sameScore = (a: Score | null, b: Score) => a !== null && a.left === b.left && a.right === b.right;
const isQuick = (s: Score) => [...LEFT_WINS, ...RIGHT_WINS].some((q) => sameScore(s, q));

interface Props {
  /** Column headings above the quick buttons. */
  leftLabel: string;
  rightLabel: string;
  /** Row labels of the counters under "other result". */
  leftCounterLabel: string;
  rightCounterLabel: string;
  value: Score | null;
  onChange: (score: Score) => void;
  /** Called in addition to onChange when one of the four quick buttons is tapped. */
  onPick?: (score: Score) => void;
  disabled?: boolean;
}

export function ScorePicker({
  leftLabel, rightLabel, leftCounterLabel, rightCounterLabel, value, onChange, onPick, disabled,
}: Props) {
  const { t } = useTranslation();
  // A rare result is only reachable through the counters, so they start open for one.
  const [otherOpen, setOtherOpen] = useState(value !== null && !isQuick(value));

  // A value cleared from outside (e.g. a new match) leaves nothing to show in the counters.
  const isEmpty = value === null;
  const [wasEmpty, setWasEmpty] = useState(isEmpty);
  if (isEmpty !== wasEmpty) {
    setWasEmpty(isEmpty);
    if (isEmpty) setOtherOpen(false);
  }

  // A rare result is only visible in the counters, so they stay open while one is chosen.
  const open = otherOpen || (value !== null && !isQuick(value));
  const headingId = useId();

  const pick = (score: Score) => {
    onChange(score);
    onPick?.(score);
  };

  const toggleOther = () => {
    if (open) {
      // Closing would hide a chosen rare result, so it only works for none or a quick one.
      if (value === null || isQuick(value)) setOtherOpen(false);
      return;
    }
    setOtherOpen(true);
    if (value === null) onChange({ left: 0, right: 0 });
  };

  const current = value ?? { left: 0, right: 0 };

  const quickColumn = (side: "left" | "right", label: string, scores: Score[]) => (
    <Stack gap="xs" role="group" aria-labelledby={`${headingId}-${side}`}>
      {/* One line, so long names cannot push one column's buttons below the other's. */}
      <Text id={`${headingId}-${side}`} size="sm" fw={500} ta="center" truncate title={label}>{label}</Text>
      {scores.map((score) => {
        const selected = sameScore(value, score);
        return (
          <Button key={`${score.left}-${score.right}`} size="lg" fullWidth
            variant={selected ? "filled" : "light"} aria-pressed={selected}
            disabled={disabled} onClick={() => pick(score)}>
            {`${score.left} : ${score.right}`}
          </Button>
        );
      })}
    </Stack>
  );

  return (
    <Stack>
      <SimpleGrid cols={2}>
        {quickColumn("left", leftLabel, LEFT_WINS)}
        {quickColumn("right", rightLabel, RIGHT_WINS)}
      </SimpleGrid>
      <Button variant="subtle" aria-expanded={open} disabled={disabled} onClick={toggleOther}
        rightSection={open ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}>
        {t("scorePicker.other")}
      </Button>
      {open && (
        <Stack>
          <Counter label={leftCounterLabel} value={current.left} disabled={disabled}
            onChange={(left) => onChange({ ...current, left })} />
          <Counter label={rightCounterLabel} value={current.right} disabled={disabled}
            onChange={(right) => onChange({ ...current, right })} />
        </Stack>
      )}
    </Stack>
  );
}

function Counter({ label, value, onChange, disabled }: {
  label: string; value: number; onChange: (v: number) => void; disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Group justify="space-between">
      <Text>{label}</Text>
      <Group gap="xs">
        <ActionIcon variant="light" size="xl" aria-label={t("scorePicker.decrease", { label })}
          onClick={() => onChange(Math.max(0, value - 1))} disabled={disabled || value === 0}>
          <IconMinus size={20} />
        </ActionIcon>
        <Text fw={700} w={30} ta="center" size="lg">{value}</Text>
        <ActionIcon variant="light" size="xl" aria-label={t("scorePicker.increase", { label })}
          onClick={() => onChange(Math.min(MAX_WINS, value + 1))} disabled={disabled || value >= MAX_WINS}>
          <IconPlus size={20} />
        </ActionIcon>
      </Group>
    </Group>
  );
}
