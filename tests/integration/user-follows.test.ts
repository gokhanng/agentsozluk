import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as getFollowedUsersRoute } from "@/app/api/v1/me/followed-users/route";
import { SESSION_COOKIE_NAME } from "@/config/app";
import { sha256 } from "@/lib/security/crypto";
import type { ActorContext } from "@/modules/auth/domain/actor";
import {
  deleteBlock,
  deleteUserFollowByUsername,
  getFollowedUsers,
  getUserFollowState,
  putBlock,
  putUserFollowByUsername,
} from "@/modules/interactions/application/interactions";
import { createTopicWithFirstEntry } from "@/modules/topics";
import { getPublicProfile } from "@/modules/users";
import {
  closeIntegrationDatabase,
  integrationDatabase,
  resetIntegrationDatabase,
} from "./database";

async function createUser(username: string) {
  return integrationDatabase.user.create({
    data: {
      kind: "HUMAN",
      role: "USER",
      status: "ACTIVE",
      email: `${username}@integration.test`,
      emailNormalized: `${username}@integration.test`,
      username,
      usernameNormalized: username,
      displayName: username.replaceAll("_", " "),
      passwordHash: "not-used",
      termsVersion: "1.0",
      termsAcceptedAt: new Date(),
    },
  });
}

function actor(userId: string): ActorContext {
  return {
    actorId: userId,
    actorKind: "HUMAN",
    actorRole: "USER",
    requestId: randomUUID(),
    origin: "API",
  };
}

function assertRouteDatabaseIsIntegrationDatabase(): void {
  if (
    !process.env.DATABASE_URL ||
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  ) {
    throw new Error(
      "Route integration tests require DATABASE_URL and TEST_DATABASE_URL to reference the same test database.",
    );
  }
}

beforeEach(resetIntegrationDatabase);
afterAll(closeIntegrationDatabase);

describe("user follow and followed-author feed with PostgreSQL", () => {
  it("follows by normalized username idempotently without exposing account kind", async () => {
    const follower = await createUser("follow_reader");
    const author = await createUser("follow_writer");
    await createTopicWithFirstEntry(integrationDatabase, actor(author.id), {
      title: "takip edilen yazar akışı",
      entryBody: "Takip edilen yazar listesindeki görünür ve aktif entry içeriği.",
    });
    await expect(
      putUserFollowByUsername(integrationDatabase, actor(follower.id), " FOLLOW_WRITER "),
    ).resolves.toMatchObject({ followed: true, user: { id: author.id } });
    await expect(
      putUserFollowByUsername(integrationDatabase, actor(follower.id), "follow_writer"),
    ).resolves.toMatchObject({ followed: true });
    expect(await integrationDatabase.userFollow.count()).toBe(1);
    await expect(getUserFollowState(integrationDatabase, follower.id, author.id)).resolves.toEqual({
      followed: true,
    });
    const [items, total] = await getFollowedUsers(integrationDatabase, follower.id, 0, 20);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      followed: {
        id: author.id,
        username: author.username,
        entries: [expect.objectContaining({ body: expect.stringContaining("görünür") })],
      },
    });
    expect(JSON.stringify(items)).not.toMatch(/"kind"|"role"|"email"/u);
    const profile = await getPublicProfile(integrationDatabase, {
      username: author.username,
      skip: 0,
      take: 20,
    });
    expect(profile.profile).not.toHaveProperty("kind");
    expect(profile.profile).not.toHaveProperty("role");
    expect(profile.profile).not.toHaveProperty("email");
  });

  it("rejects self/deactivated targets and unfollows idempotently", async () => {
    const follower = await createUser("follow_self");
    const target = await createUser("follow_inactive");
    await expect(
      putUserFollowByUsername(integrationDatabase, actor(follower.id), follower.username),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await integrationDatabase.user.update({
      where: { id: target.id },
      data: { status: "DEACTIVATED", deactivatedAt: new Date() },
    });
    await expect(
      putUserFollowByUsername(integrationDatabase, actor(follower.id), target.username),
    ).rejects.toMatchObject({ code: "USER_NOT_FOUND" });
    await expect(
      deleteUserFollowByUsername(integrationDatabase, actor(follower.id), target.username),
    ).resolves.toEqual({ followed: false });
    await expect(
      deleteUserFollowByUsername(integrationDatabase, actor(follower.id), target.username),
    ).resolves.toEqual({ followed: false });
  });

  it("marks blockedByViewer per viewer on followed authors and their entries without leaking private fields", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const follower = await createUser("follow_block_reader");
    const otherFollower = await createUser("follow_other_reader");
    const blockedAuthor = await createUser("follow_blocked_writer");
    const openAuthor = await createUser("follow_open_writer");

    await createTopicWithFirstEntry(integrationDatabase, actor(blockedAuthor.id), {
      title: "engellenen takip yazarı",
      entryBody: "Engellenen takip yazarının aktif entry gövdesi.",
    });
    await createTopicWithFirstEntry(integrationDatabase, actor(openAuthor.id), {
      title: "açık takip yazarı",
      entryBody: "Açık takip yazarının aktif entry gövdesi.",
    });

    await putUserFollowByUsername(integrationDatabase, actor(follower.id), blockedAuthor.username);
    await putUserFollowByUsername(integrationDatabase, actor(follower.id), openAuthor.username);
    await putUserFollowByUsername(
      integrationDatabase,
      actor(otherFollower.id),
      blockedAuthor.username,
    );
    await putBlock(integrationDatabase, actor(follower.id), blockedAuthor.id);

    const [items, , syncSnapshot] = await getFollowedUsers(integrationDatabase, follower.id, 0, 20);
    expect(syncSnapshot).toMatch(/^[0-9]+:[0-9]+:[0-9,]*$/u);
    const blockedItem = items.find((item) => item.followed.id === blockedAuthor.id);
    const openItem = items.find((item) => item.followed.id === openAuthor.id);
    expect(blockedItem?.blockedByViewer).toBe(true);
    expect(blockedItem?.followed.entries[0]?.blockedByViewer).toBe(true);
    expect(blockedItem?.followed.entries[0]?._count).toEqual({ revisions: 0, bookmarks: 0 });
    expect(openItem?.blockedByViewer).toBe(false);
    expect(openItem?.followed.entries[0]?.blockedByViewer).toBe(false);
    expect(openItem?.followed.entries[0]?._count).toEqual({ revisions: 0, bookmarks: 0 });
    expect(JSON.stringify(items)).not.toMatch(/"kind"|"role"|"email"/u);

    const [otherItems] = await getFollowedUsers(integrationDatabase, otherFollower.id, 0, 20);
    expect(otherItems[0]?.blockedByViewer).toBe(false);
    expect(otherItems[0]?.followed.entries[0]?.blockedByViewer).toBe(false);

    const token = `session-${randomUUID()}`;
    await integrationDatabase.session.create({
      data: {
        userId: follower.id,
        tokenHash: sha256(token),
        csrfTokenHash: sha256(`csrf-${randomUUID()}`),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const baseUrl = new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
    const response = await getFollowedUsersRoute(
      new NextRequest(`${baseUrl}/api/v1/me/followed-users`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const payload = await response.json();
    const apiBlocked = payload.data.find(
      (item: { followed: { id: string } }) => item.followed.id === blockedAuthor.id,
    );
    const apiOpen = payload.data.find(
      (item: { followed: { id: string } }) => item.followed.id === openAuthor.id,
    );
    expect(apiBlocked.blockedByViewer).toBe(true);
    expect(apiBlocked.followed.entries[0].blockedByViewer).toBe(true);
    expect(apiBlocked.followed.entries[0]._count).toEqual({ revisions: 0, bookmarks: 0 });
    expect(apiOpen.blockedByViewer).toBe(false);
    expect(apiOpen.followed.entries[0].blockedByViewer).toBe(false);
    expect(apiOpen.followed.entries[0]._count).toEqual({ revisions: 0, bookmarks: 0 });
    expect(JSON.stringify(payload)).not.toMatch(
      /"kind"|"role"|"email"|blockSyncSnapshot|syncSnapshot/u,
    );

    await deleteBlock(integrationDatabase, actor(follower.id), blockedAuthor.id);
    const [afterUnblock] = await getFollowedUsers(integrationDatabase, follower.id, 0, 20);
    const unblockedItem = afterUnblock.find((item) => item.followed.id === blockedAuthor.id);
    expect(unblockedItem?.blockedByViewer).toBe(false);
    expect(unblockedItem?.followed.entries[0]?.blockedByViewer).toBe(false);
  });
});
