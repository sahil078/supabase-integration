import express from 'express';
import { createServer } from 'node:http';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import axios from 'axios';

dotenv.config();

// Express setup
const server = express();
const httpServer = createServer(server);

// Middleware
server.use(cors());
server.use(express.json());

// Supabase initialization with Service Role
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("❌ Missing Supabase environment variables.");
    process.exit(1);
}

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    }
);

server.locals.supabase = supabase;
console.log("✅ Supabase initialized successfully");

// WATI Configuration
const WATI_BASE_URL = 'https://live-mt-server.wati.io/361402/api/v1';
const WATI_API_TOKEN = process.env.WATI_API_TOKEN;
const supportedMediaTypes = ['image', 'audio', 'video', 'voice', 'document', 'sticker'];

// ----------------------
// Helper Functions
// ----------------------
function safeTimestampConversion(ts) {
    try {
        if (!ts) return new Date().toISOString();
        if (typeof ts === "number") {
            // If it's in seconds format (10 digits), convert to milliseconds
            if (ts < 9999999999) {
                return new Date(ts * 1000).toISOString();
            }
            return new Date(ts).toISOString();
        }
        if (typeof ts === "string") return new Date(ts).toISOString();
        return new Date().toISOString();
    } catch {
        return new Date().toISOString();
    }
}

// ----------------------
// Event Handlers
// ----------------------
async function handleMessage(event) {
    // Extract text from different possible locations in the event
    let text = event.text || "";
    
    // Check if text is in nested objects
    if (!text && event.message) {
        text = event.message.text || event.message.body || "";
    }
    
    // For button responses
    if (!text && event.button) {
        text = event.button.text || "Button interaction";
    }
    
    // For list responses
    if (!text && event.list) {
        text = event.list.title || event.list.description || "List interaction";
    }
    
    // For media messages with caption
    if (!text && event.caption) {
        text = event.caption;
    }

    const { error } = await supabase.from("whatsapp_messages").insert({
        wa_id: event.waId,
        text: text,
        type: event.type || "text",
        template_name: "N/A",
        status: "received",
        direction: "incoming",
        timestamp: safeTimestampConversion(event.timestamp),
        raw_data: event,
    });
    
    if (error) {
        console.error("❌ handleMessage insert error:", error);
        // Log the full event for debugging
        console.error("Event that caused error:", JSON.stringify(event, null, 2));
    } else {
        console.log("✅ Incoming message saved:", { waId: event.waId, text: text });
    }
}

async function handleTemplateMessage(event) {
    // Extract text from different possible locations
    const text = event.text || 
                 event.templateMessage || 
                 event.message || 
                 event.body || 
                 "Template message";
    
    const { error } = await supabase.from("whatsapp_messages").insert({
        wa_id: event.waId,
        text: text,
        type: "template",
        template_name: event.templateName || "N/A",
        status: event.statusString?.toLowerCase() || "sent",
        direction: "outgoing",
        timestamp: safeTimestampConversion(event.created),
        raw_data: event,
    });
    
    if (error) {
        console.error("❌ handleTemplateMessage insert error:", error);
        console.error("Event that caused error:", JSON.stringify(event, null, 2));
    } else {
        console.log("✅ Template message saved:", { waId: event.waId, text: text });
    }
}

async function handleSessionMessage(event) {
    // Extract text from different possible locations
    const text = event.text || 
                 event.message || 
                 event.body || 
                 "Session message";
    
    const { error } = await supabase.from("whatsapp_messages").insert({
        wa_id: event.waId,
        text: text,
        type: "session",
        template_name: "N/A",
        status: event.statusString?.toLowerCase() || "sent",
        direction: "outgoing",
        timestamp: safeTimestampConversion(event.timestamp),
        raw_data: event,
    });
    
    if (error) {
        console.error("❌ handleSessionMessage insert error:", error);
        console.error("Event that caused error:", JSON.stringify(event, null, 2));
    } else {
        console.log("✅ Session message saved:", { waId: event.waId, text: text });
    }
}

async function handleDeliveryStatus(event) {
    // First try to find the message by ID
    let query = supabase
        .from("whatsapp_messages")
        .update({
            status: "delivered",
            delivered_at: safeTimestampConversion(event.timestamp),
            raw_data: event,
        })
        .eq("id", event.id);

    const { data: updatedData, error: updateError } = await query;

    // If no message was found by ID, try to find the latest message for this waId
    if (updateError || !updatedData || updatedData.length === 0) {
        const { data: latestMessage } = await supabase
            .from("whatsapp_messages")
            .select("*")
            .eq("wa_id", event.waId || event.whatsappMessageId || "unknown")
            .order("timestamp", { ascending: false })
            .limit(1)
            .single();

        if (latestMessage) {
            await supabase
                .from("whatsapp_messages")
                .update({
                    status: "delivered",
                    delivered_at: safeTimestampConversion(event.timestamp),
                    raw_data: event,
                })
                .eq("id", latestMessage.id);
        } else {
            // Create a new record if none exists
            await supabase.from("whatsapp_messages").insert({
                id: event.id,
                wa_id: event.waId || event.whatsappMessageId || "unknown",
                text: event.text || "",
                type: event.type || "text",
                template_name: "N/A",
                status: "delivered",
                direction: "incoming",
                timestamp: safeTimestampConversion(event.timestamp),
                delivered_at: safeTimestampConversion(event.timestamp),
                raw_data: event,
            });
        }
    }
}

async function handleReadStatus(event) {
    // First try to find the message by ID
    let query = supabase
        .from("whatsapp_messages")
        .update({
            status: "read",
            read_at: safeTimestampConversion(event.timestamp),
            raw_data: event,
        })
        .eq("id", event.id);

    const { data: updatedData, error: updateError } = await query;

    // If no message was found by ID, try to find the latest message for this waId
    if (updateError || !updatedData || updatedData.length === 0) {
        const { data: latestMessage } = await supabase
            .from("whatsapp_messages")
            .select("*")
            .eq("wa_id", event.waId || event.whatsappMessageId || "unknown")
            .order("timestamp", { ascending: false })
            .limit(1)
            .single();

        if (latestMessage) {
            await supabase
                .from("whatsapp_messages")
                .update({
                    status: "read",
                    read_at: safeTimestampConversion(event.timestamp),
                    raw_data: event,
                })
                .eq("id", latestMessage.id);
        } else {
            // Create a new record if none exists
            await supabase.from("whatsapp_messages").insert({
                id: event.id,
                wa_id: event.waId || event.whatsappMessageId || "unknown",
                text: event.text|| event.templateMessage || "",
                type: event.type || "text",
                template_name: "N/A",
                status: "read",
                direction: "incoming",
                timestamp: safeTimestampConversion(event.timestamp),
                read_at: safeTimestampConversion(event.timestamp),
                raw_data: event,
            });
        }
    }
}

async function handleMediaMessage(event) {
    // Extract text from different possible locations
    let text = event.text || event.caption || "";
    
    // Check if text is in nested objects
    if (!text && event.message) {
        text = event.message.text || event.message.body || "";
    }
    
    // For media messages with caption
    if (!text && event.caption) {
        text = event.caption;
    }

    const msgInsert = await supabase
        .from("whatsapp_messages")
        .insert({
            wa_id: event.waId,
            text: text,
            type: event.type,
            template_name: "N/A",
            status: "received",
            direction: "incoming",
            timestamp: safeTimestampConversion(event.timestamp),
            raw_data: event,
        })
        .select()
        .single();

    if (msgInsert.error) {
        console.error("❌ Media message insert error:", msgInsert.error);
        console.error("Event that caused error:", JSON.stringify(event, null, 2));
        return;
    }

    const filename = event.data?.split("/").pop();

    const { error: attErr } = await supabase.from("whatsapp_attachments").insert({
        message_id: msgInsert.data.id,
        type: event.type,
        caption: event.caption || "",
        sha256: event.data,
        attachment_id: filename,
        attachment_url: event.data,
        timestamp: safeTimestampConversion(event.timestamp),
    });

    if (attErr) {
        console.error("❌ Attachment insert error:", attErr);
    } else {
        console.log("✅ Media message saved:", { 
            waId: event.waId, 
            type: event.type, 
            filename: filename 
        });
    }
}

// ----------------------
// API Endpoints
// ----------------------

// Webhook endpoint
server.post('/webhook', async (req, res) => {
    try {
        console.log('Received WATI webhook:', JSON.stringify(req.body, null, 2));
        const event = req.body;

        // Store raw event in Supabase
        const { data: ev, error: evErr } = await supabase
            .from('wati_webhook_events')
            .insert({
                event_type: event.eventType,
                payload: event,
                received_at: new Date().toISOString(),
                processed: false
            })
            .select()
            .single();

        if (evErr) {
            console.error('Webhook event insert error:', evErr);
        }

        // Process event type
        let result;
        switch (event.eventType) {
            case 'message':
                console.log('Processing incoming message:', event.type);
                if (supportedMediaTypes.includes(event.type)) {
                    await handleMediaMessage(event);
                    result = { status: 'media_processed', type: event.type };
                } else {
                    await handleMessage(event);
                    result = { status: 'message_processed' };
                }
                break;
            case 'templateMessageSent':
            case 'templateMessageSent_v2':
                console.log('Processing template message:', event.templateName);
                await handleTemplateMessage(event);
                result = { status: 'template_processed' };
                break;
            case 'sessionMessageSent':
            case 'sessionMessageSent_v2':
                console.log('Processing session message');
                await handleSessionMessage(event);
                result = { status: 'session_message_processed' };
                break;
            case 'sentMessageDELIVERED':
            case 'sentMessageDELIVERED_v2':
                console.log('Processing delivery status');
                await handleDeliveryStatus(event);
                result = { status: 'delivery_status_updated' };
                break;
            case 'sentMessageREAD':
            case 'sentMessageREAD_v2':
                console.log('Processing read status');
                await handleReadStatus(event);
                result = { status: 'read_status_updated' };
                break;
            default:
                console.log('Unhandled event type:', event.eventType);
                result = { status: 'unhandled', eventType: event.eventType };
        }

        console.log('Processing result:', result);

        // Update event as processed
        if (ev?.id) {
            await supabase
                .from('wati_webhook_events')
                .update({
                    processed: true,
                    processing_result: result
                })
                .eq('id', ev.id);
        }

        res.status(200).json({ success: true, eventId: ev?.id });
    } catch (error) {
        console.error('Webhook error:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// API endpoint to get messages
server.get('/api/messages/:waNumber', async (req, res) => {
    try {
        const { waNumber } = req.params;

        if (!waNumber) {
            return res.status(400).json({ error: "WhatsApp number is required" });
        }

        // Query to get all messages for this waId ordered by timestamp
        const { data: messages, error } = await supabase
            .from('whatsapp_messages')
            .select('*')
            .eq('wa_id', waNumber)
            .order('timestamp', { ascending: true });

        if (error) {
            console.error('Error fetching messages:', error);
            return res.status(500).json({ error: 'Failed to fetch messages' });
        }

        if (!messages || messages.length === 0) {
            return res.status(200).json([]);
        }

        // Format the response
        const formattedMessages = messages.map(msg => {
            let timestampMillis;
            try {
                timestampMillis = new Date(msg.timestamp).getTime();
            } catch (e) {
                timestampMillis = Date.now();
            }

            return {
                id: msg.id,
                text: msg.text,
                direction: msg.direction,
                status: msg.status,
                timestamp: timestampMillis,
                formattedDate: msg.timestamp,
                waId: msg.wa_id
            };
        });

        // Final sort safeguard
        formattedMessages.sort((a, b) => a.timestamp - b.timestamp);

        return res.status(200).json(formattedMessages);

    } catch (error) {
        console.error('Fetch messages error:', error);
        res.status(500).json({
            error: 'Failed to fetch messages',
            ...(process.env.NODE_ENV === 'development' && { details: error.message })
        });
    }
});

// API endpoint to send messages
server.post('/api/wati/send-message', async (req, res) => {
    try {
        const { phone, message } = req.body;

        if (!phone || !message) {
            return res.status(400).json({ error: "Phone and message are required" });
        }

        // 1. First send to WATI API
        const watiResponse = await axios.post(
            `${WATI_BASE_URL}/sendSessionMessage/${phone}?messageText=${encodeURIComponent(message)}`,
            null, // No body needed for this request
            {
                headers: {
                    "Authorization": `Bearer ${WATI_API_TOKEN}`,
                    "Content-Type": "application/json"
                }
            }
        );

        // 2. Save to Supabase
        const messageData = {
            text: message,
            wa_id: phone,
            direction: "outgoing",
            status: "sent",
            timestamp: new Date().toISOString(),
            raw_data: {
                eventType: "sessionMessageSent",
                whatsappResponse: watiResponse.data
            }
        };

        const { error: insertError } = await supabase
            .from('whatsapp_messages')
            .insert(messageData);

        if (insertError) {
            console.error('Error saving message to Supabase:', insertError);
        } else {
            console.log('✅ Outgoing message saved to Supabase:', { phone, message });
        }

        res.status(200).json({
            success: true,
            messageId: watiResponse.data.id
        });

    } catch (error) {
        console.error("Error sending message:", error);

        // Determine if the error is from WATI or our system
        const errorMessage = error.response?.data?.message ||
            error.message ||
            "Failed to send message";

        res.status(500).json({
            error: errorMessage,
            details: process.env.NODE_ENV === 'development' ? error.stack : undefined
        });
    }
});

// API endpoint to send template messages
server.post('/api/wati/send-template', async (req, res) => {
    try {
        const { phone, templateName = "missed_appointment" } = req.body;

        // Validate required fields
        if (!phone) {
            return res.status(400).json({ error: "Phone number is required" });
        }

        // Send template message via WATI API
        const response = await axios.post(
            `${WATI_BASE_URL}/sendTemplateMessage?whatsappNumber=${phone}`,
            {
                template_name: templateName,
                broadcast_name: `init_${Date.now()}`,
                parameters: [{ name: "name", value: "Customer" }],
                channel_number: "27772538155"
            },
            {
                headers: {
                    Authorization: `Bearer ${WATI_API_TOKEN}`,
                    'Content-Type': 'application/json'
                }
            }
        );

        // Create a record in Supabase
        const messageData = {
            wa_id: phone,
            direction: "outgoing",
            status: "sent",
            type: "template",
            template_name: templateName,
            timestamp: new Date().toISOString(),
            raw_data: {
                eventType: "templateMessageSent",
                templateName: templateName,
                watiResponse: response.data
            }
        };

        const { error: insertError } = await supabase
            .from('whatsapp_messages')
            .insert(messageData);

        if (insertError) {
            console.error('Error saving template message to Supabase:', insertError);
        } else {
            console.log('✅ Template message saved to Supabase:', { phone, templateName });
        }

        return res.status(200).json({
            success: true,
            message: "Template message sent successfully",
            templateUsed: templateName,
            watiResponse: response.data
        });

    } catch (error) {
        console.error('Error sending template:', error);

        const errorResponse = {
            error: "Failed to send template message",
            details: error.message,
            templateName: req.body.templateName || "missed_appointment"
        };

        if (error.response) {
            errorResponse.watiError = {
                status: error.response.status,
                data: error.response.data
            };
        }

        return res.status(500).json(errorResponse);
    }
});

// API endpoint to get contacts
server.get('/api/contacts', async (req, res) => {
    try {
        const { data: messages, error } = await supabase
            .from('whatsapp_messages')
            .select('*')
            .order('timestamp', { ascending: false });

        if (error) {
            console.error('Error fetching messages:', error);
            return res.status(500).json({ error: 'Failed to fetch contacts' });
        }

        const contactMap = new Map();

        // Process each message to extract contact information
        for (const msg of messages) {
            const rawData = msg.raw_data || {};
            const waId = msg.wa_id;
            
            // Extract name from various possible locations
            let name = waId; // default to waId
            
            if (rawData.senderName) {
                name = rawData.senderName;
            } else if (rawData.contact && rawData.contact.fullName) {
                name = rawData.contact.fullName;
            } else if (rawData.contact && rawData.contact.firstName) {
                name = rawData.contact.firstName;
            } else if (rawData.profile && rawData.profile.name) {
                name = rawData.profile.name;
            }
            
            let timestamp;
            try {
                timestamp = new Date(msg.timestamp).getTime();
            } catch (e) {
                timestamp = Date.now();
            }
            
            const text = msg.text || "";

            if (!contactMap.has(waId) || timestamp > contactMap.get(waId).timestamp) {
                contactMap.set(waId, {
                    waId,
                    name,
                    lastMessage: text,
                    timestamp,
                    lastMessageTime: msg.timestamp
                });
            }
        }

        const contacts = Array.from(contactMap.values()).sort(
            (a, b) => b.timestamp - a.timestamp
        );

        res.status(200).json(contacts);
    } catch (error) {
        console.error('Error fetching contacts:', error);
        res.status(500).json({ error: 'Failed to fetch contacts' });
    }
});

// Debug endpoint to check recent webhook events
server.get('/api/debug/webhooks', async (req, res) => {
    try {
        const { data: events, error } = await supabase
            .from('wati_webhook_events')
            .select('*')
            .order('received_at', { ascending: false })
            .limit(10);

        if (error) {
            console.error('Error fetching webhook events:', error);
            return res.status(500).json({ error: 'Failed to fetch webhook events' });
        }

        res.status(200).json(events);
    } catch (error) {
        console.error('Debug error:', error);
        res.status(500).json({ error: 'Debug endpoint failed' });
    }
});

// Health Check endpoint
server.get('/api/test-supabase', async (req, res) => {
    try {
        const { data, error } = await supabase.from("whatsapp_messages").select("*").limit(1);
        if (error) throw error;

        res.status(200).json({
            status: "OK",
            supabase: "Connected",
            sample: data || [],
        });
    } catch (err) {
        res.status(500).json({
            status: "FAIL",
            supabase: "Connection error",
            details: err.message,
        });
    }
});

// ----------------------
// Start Server
// ----------------------
const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook URL: http://localhost:${PORT}/webhook`);
});

// Graceful shutdown
process.on("SIGTERM", () => {
    console.log("SIGTERM signal received: closing HTTP server");
    httpServer.close(() => {
        console.log("HTTP server closed");
    });
});

process.on("SIGINT", () => {
    console.log("SIGINT signal received: closing HTTP server");
    httpServer.close(() => {
        console.log("HTTP server closed");
    });
}); 