import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    evidenceRefs: { type: [mongoose.Schema.Types.Mixed], default: [] },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const assistantConversationSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, default: 'New Conversation', maxlength: 160 },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true, collection: 'assistantConversations' },
);

export const AssistantConversation = mongoose.model(
  'AssistantConversation',
  assistantConversationSchema,
);
