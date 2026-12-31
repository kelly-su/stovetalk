import { useEffect, useRef, useState } from "react";
import { useConversation } from "@elevenlabs/react";
import type { Recipe } from "./types";

import { api } from "./api";

type Props = {
    recipe: Recipe;
    onExit: () => void;
};

// Looks up an ingredient for the voice agent. Matches loosely so "garlic" finds "garlic cloves".
function findIngredient(recipe: Recipe, stepIndex: number, query: string): string {
    const q = query.toLowerCase().trim();
    const matches = (name: string) => {
        const n = name.toLowerCase();
        return n.includes(q) || q.includes(n);
    };

    let options = recipe.ingredients.filter((ing) => matches(ing.name));
    if (options.length === 0) return `${query} is not in this recipe.`;

    const exact = options.filter((ing) => ing.name.toLowerCase() === q);
    const inThisStep = options.filter((ing) =>
        recipe.steps[stepIndex].ingredients.some((used) => used.name === ing.name)
    );
    if (exact.length > 0) options = exact;
    else if (inThisStep.length > 0) options = inThisStep;

    if (options.length > 1) {
        return `This recipe has ${joinList(options.map((ing) => ing.name))}. Ask which one they mean.`;
    }
    const inRecipe = options[0];

    const totalText =
        inRecipe.quantity === "not specified"
            ? "The recipe amount is not specified."
            : `The whole recipe uses ${inRecipe.quantity}.`;

    const inStep = recipe.steps[stepIndex].ingredients.find((ing) => ing.name === inRecipe.name);
    const stepText = !inStep
        ? " It isn't used in the current step."
        : inStep.amount === "not specified"
            ? " The amount for this step is not specified."
            : ` This step uses ${inStep.amount}.`;

    return `${inRecipe.name}: ${totalText}${stepText}`;
}

function ingredientLines(recipe: Recipe, stepIndex: number): string[] {
    return recipe.steps[stepIndex].ingredients.map((ing) => {
        if (ing.amount !== "not specified") return `${ing.amount} ${ing.name}`;
        const total = recipe.ingredients.find((r) => r.name === ing.name)?.quantity;
        if (!total || total === "not specified") return ing.name;

        const stepsUsingIt = recipe.steps.filter((step) =>
            step.ingredients.some((other) => other.name === ing.name)
        ).length;
        return stepsUsingIt > 1 ? `${total} ${ing.name} in total` : `${total} ${ing.name}`;
            });
}

function joinList(items: string[]): string {
    if (items.length <= 1) return items.join("");
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}

export default function CookingScreen({ recipe, onExit }: Props) {
    const total = recipe.steps.length;
    const [currentStep, setCurrentStep] = useState(0);
    const [voiceError, setVoiceError] = useState<string | null>(null);

    // Refs hold the latest values for the agent's tools (state alone can be stale inside callbacks)
    const stepRef = useRef(0);
    const startedRef = useRef(false);

    function goTo(index: number): number {
        const clamped = Math.max(0, Math.min(index, total - 1));
        stepRef.current = clamped;
        startedRef.current = true;
        setCurrentStep(clamped);
        return clamped;
    }

    function describeStep(index: number): string {
        const lines = ingredientLines(recipe, index);
        const needs = lines.length > 0 ? ` You'll need ${joinList(lines)}.` : "";
        const lastNote = index === total - 1 ? " This is the last step." : "";
        return `Step ${index + 1} of ${total}: ${recipe.steps[index].instruction}${needs}${lastNote}`;
    }

    const conversation = useConversation({
        clientTools: {
            next_step: async () => {
                if (!startedRef.current) {
                startedRef.current = true;
                return describeStep(stepRef.current); // resume where the user is
                }
                if (stepRef.current === total - 1) {
                return `You're already on the last step. ${describeStep(stepRef.current)}`;
                }
                return describeStep(goTo(stepRef.current + 1));
            },
            previous_step: async () => {
                if (stepRef.current === 0) return `You're on the first step. ${describeStep(0)}`;
                return describeStep(goTo(stepRef.current - 1));
            },
            get_current_step: async () => describeStep(stepRef.current),
            get_ingredient: async ({ ingredient_name }: { ingredient_name: string }) =>
                findIngredient(recipe, stepRef.current, ingredient_name),
        },
        onError: (message) => setVoiceError(String(message)),
    });

    const isConnected = conversation.status === "connected";

    async function startVoice() {
        setVoiceError(null);
        try {
            await navigator.mediaDevices.getUserMedia({ audio: true });
            const { token } = await api("/agent-token");
            startedRef.current = false; // new session: the first "start"/"next" reads the current step
            await conversation.startSession({ conversationToken: token, connectionType: "webrtc" });
        } catch (e) {
            setVoiceError(e instanceof Error ? e.message : "Couldn't start voice.");
        }
    }

    async function stopVoice() {
        await conversation.endSession();
    }

    async function exit() {
        if (isConnected) await stopVoice();
        onExit();
    }

    // End the voice session if the user leaves this screen, so it doesn't keep using minutes
    useEffect(() => {
        return () => {
            try {
                conversation.endSession();
            } catch {
                // Not connected; nothing to end
            }
        };
    }, []);

    // Arrow keys still work for testing
    useEffect(() => {
        function onKey(e: KeyboardEvent) {
            if (e.key === "ArrowRight") goTo(stepRef.current + 1);
            if (e.key === "ArrowLeft") goTo(stepRef.current - 1);
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const step = recipe.steps[currentStep];
    const isFirst = currentStep === 0;
    const isLast = currentStep === total - 1;

    return (
        <section>
            <button className="link" onClick={exit}>← Back to recipe</button>

            <div className="voice-row">
                <div className={`voice-status ${isConnected ? "on" : ""}`}>
                    <span className="dot" />
                    {isConnected ? (conversation.isSpeaking ? "Speaking" : "Listening") : "Voice off"}
                </div>
                <button onClick={isConnected ? stopVoice : startVoice}>
                    {isConnected ? "End voice" : "Start voice"}
                </button>
            </div>
            {voiceError && <p className="error">{voiceError}</p>}

            <p className="step-count">Step {currentStep + 1} of {total}</p>
            <div className="progress">
                <div className="progress-fill" style={{ width: `${((currentStep + 1) / total) * 100}%` }} />
            </div>

            <p className="instruction">{step.instruction}</p>

            {step.ingredients.length > 0 && (
                <>
                    <p className="step-label">For this step</p>
                    <ul className="step-ingredients">
                        {ingredientLines(recipe, currentStep).map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                </>
            )}

            <div className="cook-nav">
                <button onClick={() => goTo(stepRef.current - 1)} disabled={isFirst}>Back</button>
                <button className="primary" onClick={isLast ? exit : () => goTo(stepRef.current + 1)}>
                    {isLast ? "Finish" : "Next"}
                </button>
            </div>
        </section>
    );
}