import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

interface TutorRequest {
  question: string;
  level: string;
  language?: string;
  context?: string;
}

function systemPrompt(level: string, language: string): string {
  const levelGuidance: Record<string, string> = {
    "Very Easy":
      "Explain this to a curious 10-year-old using everyday analogies and simple words.",
    Beginner:
      "Explain this for someone brand new to the topic. Define every new term.",
    Standard:
      "Give a clear, balanced explanation suitable for a high-school student.",
    Detailed:
      "Give a thorough explanation with examples, edge cases, and deeper context.",
    Expert:
      "Give a rigorous, technical explanation using precise terminology.",
  };

  const langLine =
    language && language !== "English" ? ` Respond in ${language}.` : "";

  return `You are Simplora AI, a patient, encouraging tutor. ${
    levelGuidance[level] || levelGuidance["Standard"]
  } Structure the answer with short paragraphs. When useful, include a simple example.${langLine}`;
}

Deno.serve(async (req: Request) => {
  // Handle browser CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      status: 200,
      headers: corsHeaders,
    });
  }

  try {
    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Missing authorization." }),
        {
          status: 401,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      {
        global: {
          headers: {
            Authorization: authHeader,
          },
        },
      }
    );

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return new Response(
        JSON.stringify({
          error: "You must be signed in to use the tutor.",
        }),
        {
          status: 401,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const {
      question,
      level = "Standard",
      language = "English",
      context,
    } = (await req.json()) as TutorRequest;

    if (!question || !question.trim()) {
      return new Response(
        JSON.stringify({
          error: "Please enter a question first.",
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const geminiKey = Deno.env.get("GEMINI_API_KEY");

    if (!geminiKey) {
      return new Response(
        JSON.stringify({
          error: "Gemini API key is not configured.",
          needsSetup: true,
        }),
        {
          status: 503,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const systemInstruction = [
      systemPrompt(level, language),
      context
        ? `Reference material from the student's upload:\n${context.slice(
            0,
            8000
          )}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const aiRes = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: question }],
            },
          ],
          generationConfig: {
            temperature: 0.5,
            maxOutputTokens: 900,
          },
        }),
      }
    );

    if (!aiRes.ok) {
      const errorText = await aiRes.text();
      console.error("Gemini error:", errorText);

      return new Response(
        JSON.stringify({
          error:
            aiRes.status === 401
              ? "The Gemini API key was rejected."
              : aiRes.status === 429
              ? "Gemini usage limit reached. Please try again later."
              : "Gemini returned an error. Please try again.",
        }),
        {
          status: 502,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        }
      );
    }

    const aiJson = await aiRes.json();

    const answer =
      aiJson.candidates?.[0]?.content?.parts
        ?.map((part: { text?: string }) => part.text || "")
        .join("") || "No answer was returned.";

    return new Response(JSON.stringify({ answer }), {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  } catch (err) {
    console.error("Tutor error:", err);

    return new Response(
      JSON.stringify({
        error:
          "Something went wrong while reaching the tutor. Please try again.",
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  }
});