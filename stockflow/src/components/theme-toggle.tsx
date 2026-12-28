"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { Segmented } from "@/components/ui/segmented";
import { useTheme } from "@/hooks/use-theme";

const OPTIONS = [
  { value: "system", label: "Як у системі", icon: <Monitor /> },
  { value: "light", label: "Світла", icon: <Sun /> },
  { value: "dark", label: "Темна", icon: <Moon /> },
] as const;

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return <Segmented label="Тема" value={theme} onValueChange={setTheme} options={OPTIONS} />;
}
