// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer } from "@/components/work-mode/transcript";

type Res = { 0: { transcript: string }; length: 1; isFinal: boolean };
class FakeRecognition {
  static last: FakeRecognition | null = null;
  onresult: ((e: { resultIndex: number; results: Res[] }) => void) | null = null;
  onerror = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  constructor() {
    FakeRecognition.last = this;
  }
}
const say = (transcript: string, isFinal = true) =>
  act(() => FakeRecognition.last!.onresult!({ resultIndex: 0, results: [{ 0: { transcript }, length: 1, isFinal }] }));
const w = window as unknown as Record<string, unknown>;

afterEach(() => {
  cleanup();
  delete w.webkitSpeechRecognition;
});

function setup(initial = "") {
  w.webkitSpeechRecognition = FakeRecognition;
  const sent: string[] = [];
  function Wrapper() {
    const [value, setValue] = React.useState(initial);
    return (
      <Composer id="c" label="Message" mic="message" value={value} onChange={setValue} sending={false} canSend={value.trim() !== ""}
        error={null} placeholder="" onSend={() => sent.push(value)} />
    );
  }
  render(<Wrapper />);
  return sent;
}
const mic = () => fireEvent.click(screen.getByRole("button", { name: "Dictate into message" }));

describe("composer spoken send", () => {
  it("sends the dictated text once, with the keyword stripped", () => {
    const sent = setup();
    mic();
    say("hi send that");
    expect(sent).toEqual(["hi"]);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("hi");
  });

  it("the keyword alone sends the text already in the box, and sends nothing from an empty box", () => {
    const sent = setup();
    mic();
    say("send that");
    expect(sent).toEqual([]);
    cleanup();
    const filled = setup("draft");
    mic();
    say("enter that");
    expect(filled).toEqual(["draft"]);
  });

  it("shows the hint only while listening", () => {
    setup();
    expect(screen.queryByText('say "send that" to send')).toBeNull();
    mic();
    expect(screen.getByText('say "send that" to send')).toBeTruthy();
  });

  it("typed text and interim speech never send", () => {
    const sent = setup();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "send that" } });
    mic();
    say("hello send that", false);
    expect(sent).toEqual([]);
  });
});
