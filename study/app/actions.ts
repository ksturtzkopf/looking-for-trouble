"use server";

import { getFirstUnjudgedPosition, getPlayerRow, getStanding } from "@/lib/game";
import { generateHandle, HANDLE_PATTERN } from "@/lib/handles";
import { readStudyConfiguration } from "@/lib/study-config";
import { startRunInput } from "@/lib/start-run-input";
import { isActiveStudyParticipant } from "@/lib/study-arm";
import type { UtmParams } from "@/lib/utm";
import {
  createServiceClient,
  createUserClient,
} from "@/lib/supabase/server";

interface StartRunSuccess {
  redirect: string;
  userId: string;
  isNewUser: boolean;
  deviceClass: string;
  queueLength: number;
  resetClientState: boolean;
}

export type StartRunResult =
  | { error: string; resetClientState: boolean }
  | StartRunSuccess;

const DEVICE_CLASSES = new Set(["desktop", "mobile", "tablet"]);

async function routeForExistingUser(userId: string): Promise<string> {
  const service = createServiceClient();
  const position = await getFirstUnjudgedPosition(service, userId);
  if (position === null) return "/reveal";
  return `/play/${position}`;
}

export async function startRun(input: {
  proposedHandle: string;
  deviceClass: string;
  utm: UtmParams;
}): Promise<StartRunResult> {
  const parsed = startRunInput.safeParse(input);
  if (!parsed.success) {
    return { error: "Invalid study start request.", resetClientState: false };
  }
  const request = parsed.data;
  let configuration;
  try {
    configuration = readStudyConfiguration();
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Invalid study configuration.",
      resetClientState: false,
    };
  }
  const deviceClass = DEVICE_CLASSES.has(request.deviceClass)
    ? request.deviceClass
    : "desktop";

  const userClient = await createUserClient();
  let {
    data: { user },
  } = await userClient.auth.getUser();
  let freshAnonUser = false;
  if (!user) {
    const { data, error } = await userClient.auth.signInAnonymously();
    if (error || !data.user) {
      return {
        error: `anonymous sign-in failed: ${error?.message}`,
        resetClientState: false,
      };
    }
    user = data.user;
    freshAnonUser = true;
  }

  let existing = freshAnonUser
    ? null
    : await getPlayerRow(createServiceClient(), user.id);
  let resetClientState = false;
  if (existing && !isActiveStudyParticipant(existing)) {
    const { error: signOutError } = await userClient.auth.signOut();
    if (signOutError) {
      return {
        error: `legacy session reset failed: ${signOutError.message}`,
        resetClientState: false,
      };
    }
    resetClientState = true;

    const { data, error } = await userClient.auth.signInAnonymously();
    if (error || !data.user) {
      return {
        error: `anonymous sign-in failed: ${error?.message}`,
        resetClientState,
      };
    }

    user = data.user;
    existing = null;
  }

  if (existing) {
    const standing = await getStanding(createServiceClient(), existing);
    return {
      redirect: await routeForExistingUser(user.id),
      userId: user.id,
      isNewUser: false,
      deviceClass,
      queueLength: standing.totalClips,
      resetClientState,
    };
  }

  const service = createServiceClient();

  const participantId = user.id;
  let handle = HANDLE_PATTERN.test(request.proposedHandle)
    ? request.proposedHandle
    : generateHandle();
  const bootstrap = (displayName: string) =>
    service.rpc("bootstrap_mixed_run_configured", {
      p_user_id: participantId,
      p_display_name: displayName,
      p_device_class: deviceClass,
      p_is_test: false,
      p_protocol_key: configuration.protocolKey,
      p_hint_presentation: configuration.hintPresentation,
    });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await bootstrap(handle);

    if (!result.error) {
      const bootstrap = result.data as { created?: boolean } | null;
      const player = await getPlayerRow(service, user.id);
      if (!player) {
        return {
          error: "study run could not be loaded after creation",
          resetClientState,
        };
      }
      if (bootstrap?.created !== false) {
        const { error: attributionError } = await service
          .from("users")
          .update({
            utm_source: request.utm.source,
            utm_medium: request.utm.medium,
            utm_campaign: request.utm.campaign,
            utm_content: request.utm.content,
            utm_term: request.utm.term,
            utm_captured_at: new Date().toISOString(),
          })
          .eq("id", user.id)
          .is("utm_captured_at", null);
        if (attributionError) {
          console.error(
            "UTM attribution could not be persisted",
            attributionError,
          );
        }
      }
      const standing = await getStanding(service, player);
      if (bootstrap?.created === false) {
        return {
          redirect: await routeForExistingUser(user.id),
          userId: user.id,
          isNewUser: false,
          deviceClass,
          queueLength: standing.totalClips,
          resetClientState,
        };
      }
      return {
        redirect: "/play/1",
        userId: user.id,
        isNewUser: true,
        deviceClass,
        queueLength: standing.totalClips,
        resetClientState,
      };
    }
    if (result.error.message.includes("users_display_name_key")) {
      handle = generateHandle(true);
      continue;
    }
    return { error: result.error.message, resetClientState };
  }

  return {
    error: "could not allocate a unique display name",
    resetClientState,
  };
}
