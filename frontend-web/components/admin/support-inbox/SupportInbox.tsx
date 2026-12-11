"use client";

import React from "react";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Conversation } from "./Conversation";
import { InboxToolbar } from "./InboxToolbar";
import { Ratings } from "./Ratings";
import { TicketList } from "./TicketList";
import { useSupportInbox } from "./useSupportInbox";

/**
 * Staff support inbox: tickets from the support chat, newest activity first.
 * Replies appear in the customer's chat and are emailed to them.
 *
 * Each ticket has one agent at a time: replying to an unassigned ticket assigns
 * it to you, and another agent has to take it over before they can reply, so a
 * customer never gets two people answering at once. Customers can rate a chat
 * once it ends; ratings count for the assigned agent.
 */
export function SupportInbox() {
  const {
    myId,
    filter,
    setFilter,
    owner,
    setOwner,
    ratings,
    listError,
    selected,
    ticket,
    messages,
    reply,
    setReply,
    busy,
    notice,
    setNotice,
    confirmTakeOver,
    setConfirmTakeOver,
    rootRef,
    messagesRef,
    threadRef,
    openTicket,
    closeTicket,
    loadList,
    sendReply,
    assign,
    setStatus,
    visibleTickets,
    heldByOther,
    heldByMe,
    ownTicket,
  } = useSupportInbox();

  return (
    <section ref={rootRef} className="scroll-mt-20 border border-ink/15 bg-surface rounded-card">
      <InboxToolbar
        filter={filter}
        onFilter={setFilter}
        owner={owner}
        onOwner={setOwner}
        onRefresh={() => void loadList(filter)}
      />

      {notice && (
        <div className="px-4 py-2 text-xs font-mono bg-trust/10 text-trust-strong flex justify-between gap-4">
          <span>{notice}</span>
          <button type="button" className="underline" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-[360px_1fr] min-h-[520px]">
        {/* Ticket list */}
        <TicketList
          tickets={visibleTickets}
          listError={listError}
          selected={selected}
          myId={myId}
          onOpen={openTicket}
        />

        {/* Thread */}
        <Conversation
          key={selected ?? "none"}
          selected={selected}
          ticket={ticket}
          messages={messages}
          reply={reply}
          setReply={setReply}
          busy={busy}
          threadRef={threadRef}
          messagesRef={messagesRef}
          closeTicket={closeTicket}
          sendReply={sendReply}
          assign={assign}
          setStatus={setStatus}
          setConfirmTakeOver={setConfirmTakeOver}
          heldByOther={heldByOther}
          heldByMe={heldByMe}
          ownTicket={ownTicket}
        />
      </div>

      {ratings && <Ratings ratings={ratings} />}

      {ticket && (
        <ConfirmDialog
          open={confirmTakeOver}
          onOpenChange={setConfirmTakeOver}
          title={`Take this ticket over from ${ticket.assignedName || "the other agent"}?`}
          description="They won't be able to reply until it's handed back."
          confirmLabel="Take over"
          onConfirm={() => assign("claim")}
        />
      )}
    </section>
  );
}

export default SupportInbox;
