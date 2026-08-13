import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

interface CreateRequest {
  kind: "notes" | "pdf" | "image" | "plan" | "exam";
  prompt: string;
  style?: string;
  format?: string;
  language?: string;
  examDate?: string;
  hoursPerDay?: number;
  level?: string;
  subject?: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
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
          error: "You must be signed in to generate content.",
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

    const body = (await req.json()) as CreateRequest;

    const geminiKey = Deno.env.get("GEMINI_API_KEY");

    if (!geminiKey) {
      return new Response(
        JSON.stringify({
          error:
            "Gemini AI is not configured. Please add GEMINI_API_KEY in Supabase secrets.",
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

    let systemContent = "";
    let userContent = "";

    if (body.kind === "notes") {
      systemContent = `
You are Simplora AI, an excellent study notes assistant.

Create clear, useful and student-friendly notes.

Style: ${body.style || "Study Buddy"}
Language: ${body.language || "English"}

Include:
- Clear headings
- Important points
- Simple explanations
- Examples where useful
- Key takeaways

Keep the notes concise but useful.
`;

      userContent = body.prompt;
    }

    if (body.kind === "pdf") {
      systemContent = `
You are Simplora AI, a study material generator.

Create well-structured educational content that can be converted into a PDF.

Language: ${body.language || "English"}

Include:
- Title
- Introduction
- Main sections
- Important points
- Examples
- Key takeaways

Make it student-friendly.
`;

      userContent = body.prompt;
    }

    if (body.kind === "plan") {
      const days = body.examDate
        ? Math.max(
            1,
            Math.ceil(
              (new Date(body.examDate).getTime() - Date.now()) /
                86400000
            )
          )
        : 30;

      systemContent = `
You are Simplora AI, an adaptive study planner.

Create a realistic study plan.

Student has:
- ${days} days until the exam
- ${body.hoursPerDay || 2} hours per day
- Level: ${body.level || "Beginner"}

Return ONLY valid JSON in this exact format:

{
  "title": "string",
  "totalDays": number,
  "totalHours": number,
  "days": [
    {
      "day": number,
      "date": "YYYY-MM-DD",
      "focus": "string",
      "tasks": ["string"],
      "hours": number
    }
  ],
  "tips": ["string"]
}

Do not include markdown.
`;

      userContent = `Create a study plan for ${
        body.subject || body.prompt
      }.`;
    }

    if (body.kind === "exam") {
      systemContent = `
You are Simplora AI, an exam preparation coach.

Create a focused exam preparation guide.

Include:
1. Important topics
2. Exam pattern
3. Study strategy
4. Common mistakes
5. Three sample MCQs with answers

Clearly label recommendations as "AI Recommended".

Language: ${body.language || "English"}.
`;

      userContent = body.prompt;
    }

    /*
     * Gemini API call
     */

    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=" +
        geminiKey,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: systemContent,
              },
            ],
          },
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: userContent,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 1400,
          },
        }),
      }
    );

    if (!geminiResponse.ok) {
      const errorText = await geminiResponse.text();

      console.error("Gemini error:", errorText);

      return new Response(
        JSON.stringify({
          error:
            "Gemini AI returned an error. Please check your API key and try again.",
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

    const geminiJson = await geminiResponse.json();

    const content =
      geminiJson.candidates?.[0]?.content?.parts?.[0]?.text || "";

    if (!content) {
      return new Response(
        JSON.stringify({
          error: "Gemini did not return any content. Please try again.",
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

    /*
     * Study plan JSON
     */

    if (body.kind === "plan") {
      try {
        const cleaned = content
          .replace(/```json/g, "")
          .replace(/```/g, "")
          .trim();

        const plan = JSON.parse(cleaned);

        return new Response(JSON.stringify({ plan }), {
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        });
      } catch {
        return new Response(
          JSON.stringify({
            error:
              "Could not build a study plan. Please try again.",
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
    }

    return new Response(JSON.stringify({ content }), {
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  } catch (err) {
    console.error(err);

    return new Response(
      JSON.stringify({
        error: "Something went wrong. Please try again.",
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