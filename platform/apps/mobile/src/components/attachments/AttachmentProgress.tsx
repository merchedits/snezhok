import { Text, View } from "react-native";

import { attachmentSheetStyles as styles } from "./attachmentSheetStyles";

export function formatDuration(milliseconds: number | null): string {
  const total = Math.max(0, Math.floor((milliseconds ?? 0) / 1_000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const progressSegments = Array.from({ length: 24 }, (_, index) => index);

export function CircularProgress({ progress, activeColor, inactiveColor, textColor }: { progress: number; activeColor: string; inactiveColor: string; textColor: string }) {
  const size = 52;
  const dot = 4;
  const radius = 22;
  const center = size / 2;
  const activeSegments = Math.round((progress / 100) * progressSegments.length);
  return (
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress }} style={{ width: size, height: size }}>
      {progressSegments.map((segment) => {
        const angle = (segment / progressSegments.length) * Math.PI * 2 - Math.PI / 2;
        return (
          <View
            key={segment}
            style={{
              position: "absolute",
              width: dot,
              height: dot,
              borderRadius: dot / 2,
              left: center + Math.cos(angle) * radius - dot / 2,
              top: center + Math.sin(angle) * radius - dot / 2,
              backgroundColor: segment < activeSegments ? activeColor : inactiveColor,
            }}
          />
        );
      })}
      <View style={styles.progressLabel}>
        <Text style={[styles.progressText, { color: textColor }]}>{progress}%</Text>
      </View>
    </View>
  );
}
