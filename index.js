/**
 * VAPI-GoHighLevel Integration Lambda Function - Refactored & Optimized
 * 
 * This function processes VAPI end-of-call reports and updates GoHighLevel contacts
 * with extracted information and appointment scheduling.
 * 
 * Official Documentation Referenced:
 * - AWS Lambda Node.js Runtime: https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html
 * - GoHighLevel API v2: https://highlevel.stoplight.io/docs/integrations/
 * - VAPI Webhooks: https://docs.vapi.ai/api-reference/
 */

const axios = require('axios');
const { Agent } = require('https');
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
const { CloudWatchClient, PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');

// Configuration constants
const CONFIG = {
    GHL: {
        BASE_URL: 'https://services.leadconnectorhq.com',
        API_VERSION: '2021-07-28',
        LOCATION_ID: process.env.GHL_LOCATION_ID,
    },
    VAPI: {
        // SECRET_TOKEN retrieved from Secrets Manager when needed
    },
    AWS: {
        REGION: 'us-east-2',
    }
};

// Global SSM client
const ssmClient = new SSMClient({ region: CONFIG.AWS.REGION });

// Global Secrets Manager client
const secretsClient = new SecretsManagerClient({ region: CONFIG.AWS.REGION });

// Global CloudWatch client for custom metrics
const cloudWatchClient = new CloudWatchClient({ region: CONFIG.AWS.REGION });

// HTTP connection pooling agent for performance optimization
const httpsAgent = new Agent({
    keepAlive: true,
    maxSockets: 10,
    maxFreeSockets: 10,
    timeout: 30000, // 30 seconds
    freeSocketTimeout: 30000 // 30 seconds keep-alive
});

// Optimized axios instance with connection pooling
const httpClient = axios.create({
    httpsAgent,
    timeout: 30000,
    headers: {
        'User-Agent': 'VAPI-GHL-Integration/1.0'
    }
});

/**
 * AWS Parameter Store utility
 */
class ParameterStore {
    static async getSecureParameter(name) {
        try {
            const command = new GetParameterCommand({
                Name: name,
                WithDecryption: true
            });
            const response = await ssmClient.send(command);
            return response.Parameter?.Value;
        } catch (error) {
            console.error(`Failed to get parameter ${name}:`, error.message);
            throw error;
        }
    }
}

/**
 * AWS Secrets Manager utility
 */
class SecretsManager {
    static async getSecret(name) {
        try {
            const command = new GetSecretValueCommand({
                SecretId: name
            });
            const response = await secretsClient.send(command);
            return response.SecretString;
        } catch (error) {
            console.error(`Failed to get secret ${name}:`, error.message);
            throw error;
        }
    }
}

/**
 * GoHighLevel Authentication Manager
 * Handles PIT token retrieval and validation
 */
class GHLAuth {
    constructor() {
        this.token = null;
    }

    async getValidToken() {
        if (this.token) {
            return this.token;
        }

        console.log('🔍 Retrieving PIT token from Parameter Store...');
        this.token = await ParameterStore.getSecureParameter('/vapi-ghl-integration/ghl-pit-token');
        
        if (!this.token) {
            throw new Error('PIT token not found in Parameter Store');
        }

        console.log('✅ PIT token retrieved');
        return this.token;
    }

    getAuthHeaders() {
        return {
            'Authorization': `Bearer ${this.token}`,
            'Version': CONFIG.GHL.API_VERSION,
            'Content-Type': 'application/json'
        };
    }
}

/**
 * Intelligent Field Extraction Engine
 * Extracts structured data from VAPI conversation transcripts
 */
class FieldExtractor {
    constructor() {
        // Field extraction patterns based on VAPI conversation flow
        this.extractionPatterns = {
            motivation: {
                patterns: [
                    // Extract actual user phrases about their motivation - broader patterns
                    { regex: /(we know the house better[^.!?]*)/i, group: 1 },
                    { regex: /(know.*house.*better[^.!?]*)/i, group: 1 },
                    { regex: /(there.*not.*lot.*inventory[^.!?]*)/i, group: 1 },
                    { regex: /(no.*inventory[^.!?]*)/i, group: 1 },
                    { regex: /(low.*inventory[^.!?]*)/i, group: 1 },
                    { regex: /(not.*much.*inventory[^.!?]*)/i, group: 1 },
                    { regex: /(save.*commission[^.!?]*)/i, group: 1 },
                    { regex: /(avoid.*commission[^.!?]*)/i, group: 1 },
                    { regex: /(commission.*too.*much[^.!?]*)/i, group: 1 },
                    { regex: /(agent.*fee.*too.*high[^.!?]*)/i, group: 1 },
                    { regex: /(why.*try.*own[^.!?]*)/i, group: 1 },
                    { regex: /(try.*it.*on.*own[^.!?]*)/i, group: 1 },
                    { regex: /(try.*selling.*ourselves[^.!?]*)/i, group: 1 },
                    { regex: /(sell.*it.*ourselves[^.!?]*)/i, group: 1 },
                    { regex: /(do.*it.*myself[^.!?]*)/i, group: 1 },
                    { regex: /(save.*money[^.!?]*)/i, group: 1 },
                    { regex: /(keep.*more.*money[^.!?]*)/i, group: 1 },
                    // Catch broader motivational statements
                    { regex: /(figured.*we.*could[^.!?]*)/i, group: 1 },
                    { regex: /(thought.*we.*try[^.!?]*)/i, group: 1 },
                    { regex: /(decided.*to.*try[^.!?]*)/i, group: 1 },
                    { regex: /(wanted.*to.*see.*if[^.!?]*)/i, group: 1 }
                ],
                defaultValue: null
            },
            expectations: {
                patterns: [
                    /most.*money/i,
                    /maximum.*profit/i,
                    /top.*dollar/i,
                    /best.*price/i,
                    /highest.*price/i,
                    /maximize.*profit/i,
                    // Enhanced patterns for real estate seller expectations
                    /fair.*price/i,
                    /reasonable.*price/i,
                    /market.*value/i,
                    /what.*it.*worth/i,
                    /appraised.*value/i,
                    /quick.*sale/i,
                    /sell.*fast/i,
                    /smooth.*transaction/i,
                    /easy.*process/i,
                    /no.*hassle/i,
                    /professional.*service/i,
                    /good.*experience/i
                ],
                extractValue: (text) => {
                    // Priority-based extraction for seller expectations
                    if (/most.*money|maximum.*profit|top.*dollar|highest.*price|maximize.*profit/i.test(text)) return 'Get the most money possible';
                    if (/market.*value|what.*it.*worth|appraised.*value|fair.*price/i.test(text)) return 'Fair market value';
                    if (/quick.*sale|sell.*fast/i.test(text)) return 'Quick sale';
                    if (/smooth.*transaction|easy.*process|no.*hassle/i.test(text)) return 'Smooth process';
                    if (/professional.*service|good.*experience/i.test(text)) return 'Professional service';
                    return null;
                },
                defaultValue: 'Get the most money possible'
            },
            disappointments: {
                patterns: [
                    /agent.*call/i,
                    /realtor.*call/i,
                    /too many.*call/i,
                    /amount.*agent/i,
                    /frustrated.*agent/i,
                    /annoying.*call/i,
                    /quality.*buyer/i,
                    /quality.*of.*buyer/i,
                    /buyer.*quality/i,
                    /buyers.*following.*up/i,
                    /disappointed.*buyer/i,
                    /bad.*buyer/i,
                    /poor.*buyer/i,
                    /serious.*buyer/i,
                    /lack.*serious.*buyer/i,
                    /no.*serious.*buyer/i,
                    /finding.*serious.*buyer/i,
                    /getting.*serious.*buyer/i
                ],
                extractValue: (text) => {
                    // HIGHEST PRIORITY: Direct "serious buyers" mentions
                    if (/lack.*serious.*buyer|no.*serious.*buyer|serious.*buyer/i.test(text)) return 'Lack of serious buyers';
                    // Secondary priority: Generic buyer quality issues
                    if (/buyer.*quality|quality.*buyer/i.test(text)) return 'Buyer Quality';
                    // Tertiary priority: Agent-related disappointments
                    if (/agent.*call|realtor.*call/i.test(text)) return 'Agent calls';
                    return null;
                },
                defaultValue: 'Agent calls'
            },
            concerns: {
                patterns: [
                    /finding.*buyer/i,
                    /real.*buyer/i,
                    /qualified.*buyer/i,
                    /serious.*buyer/i,
                    /good.*buyer/i,
                    /buyer.*quality/i,
                    // Enhanced patterns for real estate seller concerns
                    /pricing.*right/i,
                    /price.*too.*high/i,
                    /price.*too.*low/i,
                    /market.*condition/i,
                    /timing.*market/i,
                    /legal.*issue/i,
                    /paperwork/i,
                    /contract.*negotiation/i,
                    /closing.*process/i,
                    /showing.*house/i,
                    /safety.*concern/i,
                    /security.*issue/i,
                    /fraud.*scam/i,
                    /lowball.*offer/i,
                    /inspection.*issue/i,
                    /financing.*fall.*through/i
                ],
                extractValue: (text) => {
                    // Priority-based extraction for seller concerns
                    if (/finding.*buyer|qualified.*buyer|serious.*buyer|buyer.*quality/i.test(text)) return 'Finding qualified buyers';
                    if (/pricing.*right|price.*too.*high|price.*too.*low/i.test(text)) return 'Pricing concerns';
                    if (/legal.*issue|paperwork|contract.*negotiation/i.test(text)) return 'Legal/paperwork concerns';
                    if (/market.*condition|timing.*market/i.test(text)) return 'Market timing concerns';
                    if (/safety.*concern|security.*issue|fraud.*scam/i.test(text)) return 'Safety/security concerns';
                    if (/inspection.*issue|financing.*fall.*through|lowball.*offer/i.test(text)) return 'Transaction concerns';
                    return null;
                },
                defaultValue: 'Finding qualified buyers'
            },
            timeline: {
                patterns: [
                    // Specific timeline phrases - HIGHEST priority
                    { regex: /end\s+of\s+(?:the\s+)?year/i, value: 'End of Year' },
                    { regex: /year.*end|end.*year/i, value: 'End of Year' },
                    { regex: /by\s+(?:the\s+)?end\s+of\s+(?:the\s+)?year/i, value: 'End of Year' },

                    // Season patterns - HIGHEST priority for actual timeline answers
                    { regex: /(?:by\s+(?:the\s+)?|in\s+(?:the\s+)?|done\s+by\s+(?:the\s+)?)spring/i, value: 'Spring' },
                    { regex: /(?:by\s+(?:the\s+)?|in\s+(?:the\s+)?|done\s+by\s+(?:the\s+)?)summer/i, value: 'Summer' },
                    { regex: /(?:by\s+(?:the\s+)?|in\s+(?:the\s+)?|done\s+by\s+(?:the\s+)?)(?:fall|autumn)/i, value: 'Fall' },
                    { regex: /(?:by\s+(?:the\s+)?|in\s+(?:the\s+)?|done\s+by\s+(?:the\s+)?)winter/i, value: 'Winter' },

                    // Month patterns - high priority
                    { regex: /\b(january|jan)\b/i, value: 'January' },
                    { regex: /\b(february|feb)\b/i, value: 'February' },
                    { regex: /\b(march|mar)\b/i, value: 'March' },
                    { regex: /\b(april|apr)\b/i, value: 'April' },
                    { regex: /\b(may)\b/i, value: 'May' },
                    { regex: /\b(june|jun)\b/i, value: 'June' },
                    { regex: /\b(july|jul)\b/i, value: 'July' },
                    { regex: /\b(august|aug)\b/i, value: 'August' },
                    { regex: /\b(september|sep)\b/i, value: 'September' },
                    { regex: /\b(october|oct)\b/i, value: 'October' },
                    { regex: /\b(november|nov)\b/i, value: 'November' },
                    { regex: /\b(december|dec)\b/i, value: 'December' },

                    // "By month" patterns
                    { regex: /by\s+(january|jan)/i, value: 'January' },
                    { regex: /by\s+(february|feb)/i, value: 'February' },
                    { regex: /by\s+(march|mar)/i, value: 'March' },
                    { regex: /by\s+(april|apr)/i, value: 'April' },
                    { regex: /by\s+(may)/i, value: 'May' },
                    { regex: /by\s+(june|jun)/i, value: 'June' },
                    { regex: /by\s+(july|jul)/i, value: 'July' },
                    { regex: /by\s+(august|aug)/i, value: 'August' },
                    { regex: /by\s+(september|sep)/i, value: 'September' },
                    { regex: /by\s+(october|oct)/i, value: 'October' },
                    { regex: /by\s+(november|nov)/i, value: 'November' },
                    { regex: /by\s+(december|dec)/i, value: 'December' },

                    // Day patterns - LOWEST priority (to avoid matching conditional statements)
                    { regex: /(?:sell.*in|sold.*in|done.*in)\s*90.*day/i, value: '90 days' },
                    { regex: /(?:sell.*in|sold.*in|done.*in)\s*3.*month/i, value: '90 days' },
                    { regex: /(?:sell.*in|sold.*in|done.*in)\s*60.*day/i, value: '60 days' },
                    { regex: /(?:sell.*in|sold.*in|done.*in)\s*30.*day/i, value: 'Within 30 days' },
                    { regex: /asap|immediately|right away/i, value: 'Immediately' }
                ],
                defaultValue: null
            },
            nextDestination: {
                patterns: [
                    // Special cases for international/general moves - HIGHEST priority
                    { regex: /(out of (?:the )?country)/i, group: 1 },
                    { regex: /(overseas)/i, group: 1 },
                    { regex: /(abroad)/i, group: 1 },
                    { regex: /(international(?:ly)?)/i, group: 1 },

                    // Direct location mentions - HIGH priority with context
                    { regex: /(?:going|moving).*to\s+(Hawaii|Honolulu|Maui|Oahu)/i, group: 1 },
                    { regex: /(?:going|moving).*to\s+(Arizona|Phoenix|Tucson|Scottsdale)/i, group: 1 },
                    { regex: /(?:going|moving).*to\s+(California|Los Angeles|San Francisco|San Diego)/i, group: 1 },
                    { regex: /(?:going|moving).*to\s+(Texas|Austin|Dallas|Houston)/i, group: 1 },
                    { regex: /(?:going|moving).*to\s+(Florida|Miami|Orlando|Tampa)/i, group: 1 },
                    { regex: /(?:going|moving).*to\s+(New York|NYC|Brooklyn|Manhattan)/i, group: 1 },
                    { regex: /(?:going|moving).*to\s+(Illinois|Chicago)/i, group: 1 },

                    // Direct mentions in destination context
                    { regex: /\b(Hawaii|Honolulu|Maui|Oahu)\b/i, group: 1 },
                    { regex: /\b(Arizona|Phoenix|Tucson|Scottsdale)\b/i, group: 1 },
                    { regex: /\b(California|Los Angeles|San Francisco|San Diego)\b/i, group: 1 },
                    { regex: /\b(Texas|Austin|Dallas|Houston)\b/i, group: 1 },
                    { regex: /\b(Florida|Miami|Orlando|Tampa)\b/i, group: 1 },
                    { regex: /\b(New York|NYC|Brooklyn|Manhattan)\b/i, group: 1 },
                    { regex: /\b(Illinois|Chicago)\b/i, group: 1 },

                    // Context-based patterns - more specific to avoid matching assistant text
                    { regex: /(?:we're|we are).*(?:moving|going).*to\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i, group: 1 },
                    { regex: /(?:moving|relocating|going).*to\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?:\s+by|\.|,|$)/i, group: 1 }
                ],
                staticLocations: [
                    'out of the country', 'overseas', 'abroad', 'international',
                    'Hawaii', 'Honolulu', 'Maui', 'Oahu', 'Arizona', 'Phoenix', 'Chicago', 'New York',
                    'Los Angeles', 'Miami', 'Boston', 'Texas', 'California', 'Florida', 'Illinois',
                    'New Jersey', 'Louisiana', 'Kentucky'
                ],
                defaultValue: null
            },
            expectations_price: {
                patterns: [
                    { regex: /(\d{6,})\s*dollar/i, format: (match) => `$${parseInt(match[1]).toLocaleString()}` },
                    { regex: /get\s+(\d{6,})/i, format: (match) => `$${parseInt(match[1]).toLocaleString()}` },
                    { regex: /\$?\s*(\d{3,}),?(\d{3})/i, format: (match) => `$${match[1]},${match[2]}` },
                    { regex: /(\d+)\s*million/i, format: (match) => `$${match[1]}M` }
                ],
                defaultValue: null
            },
            callAttemptCounter: {
                patterns: [
                    // ALWAYS use auto-calculation - never extract from conversation text
                ],
                defaultValue: 'auto' // Will be calculated based on existing call history
            },
            opennessToRelist: {
                patterns: [
                    // Direct user statements
                    { regex: /open.*relist/i, value: 'Yes' },
                    { regex: /willing.*relist/i, value: 'Yes' },
                    { regex: /consider.*relist/i, value: 'Yes' },
                    { regex: /talk.*to.*agents/i, value: 'Yes' },
                    { regex: /work.*with.*agent/i, value: 'Yes' },
                    { regex: /will.*talk.*to.*agents.*if.*don.*find.*buyer/i, value: 'Yes' },
                    { regex: /if.*don.*find.*buyer.*talk.*agent/i, value: 'Yes' },
                    { regex: /2.*week.*then.*agent/i, value: 'Yes' },
                    { regex: /next.*2.*week.*agent/i, value: 'Yes' },
                    { regex: /if.*don.*get.*serious.*buyer.*talk.*agents/i, value: 'Yes' },
                    { regex: /if.*30.*days.*don.*get.*buyer.*agent/i, value: 'Yes' },
                    { regex: /30.*days.*serious.*buyer.*agent/i, value: 'Yes' },
                    { regex: /will.*talk.*to.*agents.*with.*buyers/i, value: 'Yes' },
                    { regex: /if.*no.*serious.*buyer.*agent/i, value: 'Yes' },
                    { regex: /conditional.*agent/i, value: 'Yes' },
                    // Common transcript phrases
                    { regex: /go.*with.*agent/i, value: 'Yes' },
                    { regex: /use.*agent/i, value: 'Yes' },
                    { regex: /get.*agent/i, value: 'Yes' },
                    { regex: /hire.*agent/i, value: 'Yes' },
                    { regex: /find.*agent/i, value: 'Yes' },
                    { regex: /agent.*help/i, value: 'Yes' },
                    { regex: /realtor.*help/i, value: 'Yes' },
                    // More flexible agent patterns
                    { regex: /\bagent\b/i, value: 'Yes' },
                    { regex: /\brealtor\b/i, value: 'Yes' },
                    { regex: /list.*with.*someone/i, value: 'Yes' },
                    { regex: /get.*help.*sell/i, value: 'Yes' },
                    { regex: /someone.*help.*sell/i, value: 'Yes' },
                    { regex: /professional.*help/i, value: 'Yes' },
                    { regex: /real.*estate.*agent/i, value: 'Yes' },
                    // AI Summary patterns (common phrasing from VAPI analysis)
                    { regex: /willing.*to.*work.*with.*agent/i, value: 'Yes' },
                    { regex: /open.*to.*working.*with.*agent/i, value: 'Yes' },
                    { regex: /expressed.*willingness.*agent/i, value: 'Yes' },
                    { regex: /mentioned.*working.*with.*agent/i, value: 'Yes' },
                    { regex: /considering.*agent.*assistance/i, value: 'Yes' },
                    { regex: /would.*consider.*agent/i, value: 'Yes' },
                    { regex: /agreed.*to.*work.*with.*agent/i, value: 'Yes' },
                    { regex: /expressed.*concerns.*about.*buyer.*quality/i, value: 'Yes' },
                    // Negative patterns
                    { regex: /not.*interested.*relist/i, value: 'No' },
                    { regex: /don.*want.*relist/i, value: 'No' },
                    { regex: /no.*relist/i, value: 'No' },
                    { regex: /never.*agent/i, value: 'No' },
                    { regex: /refuses.*agent/i, value: 'No' },
                    { regex: /no.*agent/i, value: 'No' },
                    // Maybe patterns
                    { regex: /maybe.*relist/i, value: 'Maybe' },
                    { regex: /possibly.*relist/i, value: 'Maybe' },
                    { regex: /might.*consider.*agent/i, value: 'Maybe' }
                ],
                defaultValue: 'Unknown'
            }
        };
    }

    /**
     * Main extraction method - processes VAPI conversation data with confidence scoring
     * @param {Object} callData - VAPI call data containing transcript and analysis
     * @returns {Object} Extracted field values with metadata
     */
    extractFromCall(callData) {
        console.log('🧠 Starting enhanced field extraction with confidence scoring...');

        // Get all available text sources
        const textSources = this.getTextSources(callData);
        const combinedText = textSources.join(' ').toLowerCase();

        console.log(`📄 Analyzing text from ${textSources.length} sources (${combinedText.length} chars)`);

        const extractedData = {};
        const extractionMetadata = {};

        // PRIORITY ORDER: Motivation and Timeline are most critical for business
        const fieldPriority = [
            'motivation',     // #1 Priority: Why they're selling FSBO
            'timeline',       // #2 Priority: When they need to sell
            'expectations',   // #3 Priority: What they expect
            'expectations_price', // #4 Priority: Price expectations
            'concerns',       // #5 Priority: What worries them
            'nextDestination', // #6 Priority: Where they're moving
            'disappointments', // #7 Priority: What's not working
            'opennessToRelist', // #8 Priority: Will they use an agent
            'callAttemptCounter' // #9 Priority: Call tracking
        ];

        // Extract each field with confidence scoring
        for (const fieldName of fieldPriority) {
            const config = this.extractionPatterns[fieldName];
            if (config) {
                const result = this.extractFieldWithConfidence(fieldName, combinedText, config);
                if (result.value) {
                    extractedData[fieldName] = result.value;
                    extractionMetadata[fieldName] = {
                        confidence: result.confidence,
                        method: result.method,
                        pattern: result.matchDetails
                    };

                    // Enhanced logging with confidence scores
                    const confidenceLabel = result.confidence >= 90 ? '🎯 HIGH' :
                                          result.confidence >= 70 ? '✅ GOOD' :
                                          result.confidence >= 50 ? '⚠️ MEDIUM' : '❌ LOW';

                    console.log(`${confidenceLabel} ${fieldName}: "${result.value}" (${result.confidence}% confidence)`);
                }
            }
        }

        // Add system fields
        extractedData.lastContact = new Date().toISOString().split('T')[0];
        extractedData.callSummary = this.generateCallSummary(callData, extractedData);

        // Add extraction metadata for monitoring
        extractedData._extractionMetadata = extractionMetadata;

        const avgConfidence = this.calculateAverageConfidence(extractionMetadata);
        console.log(`📊 Extraction complete: ${Object.keys(extractedData).length} fields extracted (${avgConfidence}% avg confidence)`);

        return extractedData;
    }

    /**
     * Calculate average confidence across all extracted fields
     * @param {Object} metadata - Extraction metadata
     * @returns {number} Average confidence score
     */
    calculateAverageConfidence(metadata) {
        const confidenceScores = Object.values(metadata).map(m => m.confidence);
        if (confidenceScores.length === 0) return 0;
        return Math.round(confidenceScores.reduce((sum, score) => sum + score, 0) / confidenceScores.length);
    }

    getTextSources(callData) {
        const sources = [];
        
        // VAPI AI summary (highest priority)
        if (callData.message?.analysis?.summary) {
            sources.push(callData.message.analysis.summary);
        }
        
        // Raw transcript
        if (callData.message?.transcript) {
            sources.push(callData.message.transcript);
        }
        
        // Extract from conversation messages
        if (callData.message?.artifact?.messages) {
            for (const msg of callData.message.artifact.messages) {
                if (msg.message && msg.role === 'user') {
                    sources.push(msg.message);
                }
            }
        }
        
        return sources.filter(text => text && typeof text === 'string' && text.length > 0);
    }

    extractField(fieldName, text, config) {
        if (fieldName === 'timeline' && config.patterns) {
            // Special handling for timeline with specific values
            for (const pattern of config.patterns) {
                if (pattern.regex && pattern.value) {
                    if (pattern.regex.test(text)) {
                        return pattern.value;
                    }
                }
            }
        } else if (fieldName === 'motivation') {
            // Extract actual user phrases for motivation (not categories)
            for (const pattern of config.patterns) {
                const match = text.match(pattern.regex);
                if (match && match[pattern.group]) {
                    return match[pattern.group].trim();
                }
            }
        } else if (fieldName === 'nextDestination') {
            // Special handling for locations
            for (const pattern of config.patterns) {
                const match = text.match(pattern.regex);
                if (match && match[pattern.group]) {
                    return match[pattern.group].trim();
                }
            }
            // Check for static location mentions
            for (const location of config.staticLocations) {
                if (text.includes(location.toLowerCase())) {
                    return location;
                }
            }
        } else if (fieldName === 'expectations_price') {
            // Special handling for price extraction
            for (const pattern of config.patterns) {
                const match = text.match(pattern.regex);
                if (match && pattern.format) {
                    return pattern.format(match);
                }
            }
        } else if (fieldName === 'callAttemptCounter') {
            // Special handling for call attempt counter
            for (const pattern of config.patterns) {
                if (pattern.regex && pattern.value) {
                    if (pattern.regex.test(text)) {
                        return pattern.value;
                    }
                }
            }
            return config.defaultValue; // Return 'auto' for calculation later
        } else if (fieldName === 'opennessToRelist') {
            // Special handling for openness to relist
            for (const pattern of config.patterns) {
                if (pattern.regex && pattern.value) {
                    if (pattern.regex.test(text)) {
                        return pattern.value;
                    }
                }
            }
            return config.defaultValue;
        } else if (config.extractValue && typeof config.extractValue === 'function') {
            // Custom extraction function (for disappointments)
            const customValue = config.extractValue(text);
            if (customValue) return customValue;
            
            // Fall back to pattern matching
            if (config.patterns && Array.isArray(config.patterns)) {
                for (const pattern of config.patterns) {
                    if (pattern.test(text)) {
                        return config.defaultValue;
                    }
                }
            }
        } else if (config.patterns && Array.isArray(config.patterns)) {
            // Standard pattern matching
            for (const pattern of config.patterns) {
                if (pattern.test(text)) {
                    return config.defaultValue;
                }
            }
        }

        return null;
    }

    /**
     * Enhanced extraction with confidence scoring
     * @param {string} fieldName - Field being extracted
     * @param {string} text - Text to analyze
     * @param {Object} config - Field configuration
     * @returns {Object} {value, confidence, method, matchDetails}
     */
    extractFieldWithConfidence(fieldName, text, config) {
        let extractedValue = null;
        let confidence = 0;
        let method = 'none';
        let matchDetails = null;

        if (fieldName === 'timeline' && config.patterns) {
            // PRIORITY: Timeline extraction (business critical)
            for (const pattern of config.patterns) {
                if (pattern.regex && pattern.value) {
                    if (pattern.regex.test(text)) {
                        extractedValue = pattern.value;
                        confidence = 95; // High confidence for timeline patterns
                        method = 'timeline_specific';
                        matchDetails = pattern.regex.toString();
                        break;
                    }
                }
            }
        } else if (fieldName === 'motivation') {
            // Extract actual user phrases for motivation with confidence scoring
            for (const pattern of config.patterns) {
                const match = text.match(pattern.regex);
                if (match && match[pattern.group]) {
                    extractedValue = match[pattern.group].trim();
                    confidence = 85; // High confidence for direct user phrases
                    method = 'motivation_phrase';
                    matchDetails = pattern.regex.toString();
                    break;
                }
            }
        } else if (fieldName === 'nextDestination') {
            // Location extraction with confidence scoring
            for (const pattern of config.patterns) {
                const match = text.match(pattern.regex);
                if (match && match[pattern.group]) {
                    extractedValue = match[pattern.group].trim();
                    confidence = 90; // High confidence for location extraction
                    method = 'location_pattern';
                    matchDetails = pattern.regex.toString();
                    break;
                }
            }

            if (!extractedValue) {
                // Static location fallback
                for (const location of config.staticLocations) {
                    if (text.includes(location.toLowerCase())) {
                        extractedValue = location;
                        confidence = 65; // Lower confidence for static matching
                        method = 'static_location';
                        matchDetails = location;
                        break;
                    }
                }
            }
        } else if (fieldName === 'expectations_price') {
            // Price extraction with high confidence
            for (const pattern of config.patterns) {
                const match = text.match(pattern.regex);
                if (match && pattern.format) {
                    extractedValue = pattern.format(match);
                    confidence = 95; // Very high confidence for price patterns
                    method = 'price_pattern';
                    matchDetails = pattern.regex.toString();
                    break;
                }
            }
        } else if (fieldName === 'callAttemptCounter') {
            // Call counter with confidence
            for (const pattern of config.patterns) {
                if (pattern.regex && pattern.value) {
                    if (pattern.regex.test(text)) {
                        extractedValue = pattern.value;
                        confidence = 80; // Good confidence for counter patterns
                        method = 'counter_pattern';
                        matchDetails = pattern.regex.toString();
                        break;
                    }
                }
            }
            if (!extractedValue) {
                extractedValue = config.defaultValue;
                confidence = 50; // Medium confidence for auto-calculation
                method = 'auto_calculation';
            }
        } else if (fieldName === 'opennessToRelist') {
            // Openness to relist with confidence
            for (const pattern of config.patterns) {
                if (pattern.regex && pattern.value) {
                    if (pattern.regex.test(text)) {
                        extractedValue = pattern.value;
                        // Higher confidence for explicit yes/no patterns
                        confidence = pattern.value === 'Yes' ? 85 :
                                   pattern.value === 'No' ? 80 : 70;
                        method = 'relist_pattern';
                        matchDetails = pattern.regex.toString();
                        break;
                    }
                }
            }
            if (!extractedValue) {
                extractedValue = config.defaultValue;
                confidence = 25; // Low confidence for unknown
                method = 'default_unknown';
            }
        } else if (config.extractValue && typeof config.extractValue === 'function') {
            // PRIORITY: Enhanced fields with custom extraction (motivation, expectations, concerns, disappointments)
            const customValue = config.extractValue(text);
            if (customValue) {
                extractedValue = customValue;
                confidence = this.calculateCustomFieldConfidence(fieldName, customValue, text);
                method = 'enhanced_custom';
                matchDetails = 'custom_function';
            } else {
                // Fallback to pattern matching
                if (config.patterns && Array.isArray(config.patterns)) {
                    for (const pattern of config.patterns) {
                        if (pattern.test(text)) {
                            extractedValue = config.defaultValue;
                            confidence = 60; // Lower confidence for fallback
                            method = 'pattern_fallback';
                            matchDetails = pattern.toString();
                            break;
                        }
                    }
                }
            }
        } else if (config.patterns && Array.isArray(config.patterns)) {
            // Standard pattern matching
            for (const pattern of config.patterns) {
                if (pattern.test(text)) {
                    extractedValue = config.defaultValue;
                    confidence = 70; // Standard confidence for basic patterns
                    method = 'standard_pattern';
                    matchDetails = pattern.toString();
                    break;
                }
            }
        }

        return {
            value: extractedValue,
            confidence,
            method,
            matchDetails
        };
    }

    /**
     * Calculate confidence for enhanced custom extraction fields
     * @param {string} fieldName - Field name
     * @param {string} extractedValue - Extracted value
     * @param {string} text - Original text
     * @returns {number} Confidence score (0-100)
     */
    calculateCustomFieldConfidence(fieldName, extractedValue, text) {
        // BUSINESS PRIORITY: Motivation and Timeline get highest confidence boosts
        switch (fieldName) {
            case 'motivation':
                // Highest business priority - confidence boost
                if (extractedValue === 'Save commission') return 95;
                if (extractedValue === 'Avoid high fees') return 90;
                if (extractedValue === 'DIY approach') return 85;
                if (extractedValue === 'Save money') return 80;
                return 75;

            case 'expectations':
                // High business priority
                if (extractedValue === 'Get the most money possible') return 90;
                if (extractedValue === 'Fair market value') return 85;
                if (extractedValue === 'Quick sale') return 80;
                if (extractedValue === 'Smooth process') return 75;
                return 70;

            case 'concerns':
                // Important for follow-up strategy
                if (extractedValue === 'Finding qualified buyers') return 85;
                if (extractedValue.includes('concerns')) return 80;
                return 75;

            case 'disappointments':
                // Recently enhanced - good confidence
                if (extractedValue === 'Lack of serious buyers') return 95;
                if (extractedValue === 'Buyer Quality') return 85;
                if (extractedValue === 'Agent calls') return 75;
                return 70;

            default:
                return 75; // Default confidence for custom extractions
        }
    }

    generateCallSummary(callData, extractedData) {
        const summary = callData.message?.analysis?.summary;
        if (!summary) return 'VAPI call completed - no summary available';
        
        // Keep summary concise for field storage
        return summary.length > 500 ? summary.substring(0, 500) + '...' : summary;
    }
}

/**
 * GoHighLevel Custom Fields Manager
 * Handles field mapping and contact updates
 */
class GHLFieldsManager {
    constructor(authManager) {
        this.auth = authManager;
        this.fieldMappings = null;
    }

    async initialize() {
        console.log('🔧 Loading GoHighLevel custom field mappings...');

        try {
            // Apply enterprise resilience patterns for critical GHL API operation
            const response = await ResilienceManager.withCircuitBreaker('GHL-CustomFields', async () => {
                return await ResilienceManager.retryWithBackoff(async () => {
                    return await httpClient.get(`${CONFIG.GHL.BASE_URL}/locations/${CONFIG.GHL.LOCATION_ID}/customFields`, {
                        headers: this.auth.getAuthHeaders(),
                        timeout: 15000
                    });
                }, {
                    circuitBreakerKey: 'GHL-CustomFields',
                    maxAttempts: 3,
                    baseDelayMs: 200, // Start with 200ms for API calls
                });
            }, {
                failureThreshold: 3, // More sensitive for critical infrastructure
                recoveryTimeoutMs: 60000 // 1 minute recovery time
            });

            const customFields = response.data.customFields || [];
            console.log(`📊 Retrieved ${customFields.length} custom fields from GoHighLevel`);

            // Create field mapping lookup
            this.fieldMappings = {};
            customFields.forEach(field => {
                const key = field.name.toLowerCase().replace(/[^a-z0-9]/g, '');
                this.fieldMappings[key] = {
                    id: field.id,
                    name: field.name,
                    type: field.dataType
                };
            });

            console.log('✅ Custom field mappings loaded');
            return true;
        } catch (error) {
            console.error('❌ Failed to load custom field mappings:', error.message);
            throw error;
        }
    }

    /**
     * Calculate call attempt counter by incrementing existing counter value
     * @param {string} contactId - GoHighLevel contact ID
     * @returns {string} Incremented call attempt count (+1 from current)
     */
    async calculateCallAttemptCounter(contactId) {
        try {
            // Use v2 approach: Count notes to determine call attempts (more reliable)
            const response = await httpClient.get(
                `${CONFIG.GHL.BASE_URL}/contacts/${contactId}/notes`,
                {
                    headers: this.auth.getAuthHeaders(),
                    timeout: 15000
                }
            );

            const notes = response.data.notes || [];
            // Count notes that contain call-related keywords (matching v2 logic)
            const callNotes = notes.filter(note => {
                const body = note.body ? note.body.toLowerCase() : '';
                return body.includes('call') || body.includes('contacted') || body.includes('spoke with');
            });

            const callCount = callNotes.length + 1; // +1 for the current call
            console.log(`📊 Call Attempt Counter: ${callNotes.length} existing notes → ${callCount} total calls`);
            return String(callCount);
        } catch (error) {
            console.log('⚠️ Could not retrieve contact notes for call counter calculation:', error.message);
            return '1'; // Default to 1 if unable to calculate
        }
    }

    /**
     * Update contact with extracted field data
     * @param {string} contactId - GoHighLevel contact ID
     * @param {Object} extractedData - Data extracted from VAPI call
     * @returns {Object} Update result
     */
    async updateContactFields(contactId, extractedData) {
        if (!this.fieldMappings) {
            throw new Error('Field mappings not initialized');
        }

        console.log(`🔄 Updating contact ${contactId} with extracted data...`);
        
        // Always calculate call attempt counter for every call (critical business metric)
        console.log('🔢 Calculating call attempt counter for this call...');
        extractedData.callAttemptCounter = await this.calculateCallAttemptCounter(contactId);
        console.log(`📊 Call attempt counter calculated: ${extractedData.callAttemptCounter}`);
        
        const customFieldUpdates = [];
        
        // Map extracted data to custom fields
        const fieldMapping = {
            'motivation': 'motivation',
            'expectations': 'expectations', 
            'disappointments': 'disappointments',
            'concerns': 'concerns',
            'timeline': 'timeline',
            'nextDestination': 'nextdestination',
            'expectations_price': 'expectations', // Can map price to expectations
            'lastContact': 'lastcontact',
            'callSummary': 'latestcallsummary',
            'callAttemptCounter': 'callattemptcounter',
            'opennessToRelist': 'opennesstorellist'
        };

        for (const [extractedField, ghlFieldKey] of Object.entries(fieldMapping)) {
            const value = extractedData[extractedField];
            if (!value) continue;

            const fieldInfo = this.fieldMappings[ghlFieldKey];
            if (!fieldInfo) {
                console.log(`⚠️ No mapping found for field: ${ghlFieldKey}`);
                continue;
            }

            customFieldUpdates.push({
                id: fieldInfo.id,
                value: String(value)
            });
            
            console.log(`📝 Mapped: ${extractedField} → ${fieldInfo.name} = "${value}"`);
        }

        if (customFieldUpdates.length === 0) {
            console.log('⚠️ No fields to update');
            return { fieldsUpdated: 0, success: true };
        }

        // Update contact
        try {
            const updatePayload = { customFields: customFieldUpdates };

            // Apply enterprise resilience patterns for contact updates
            const response = await ResilienceManager.withCircuitBreaker('GHL-ContactUpdate', async () => {
                return await ResilienceManager.retryWithBackoff(async () => {
                    return await httpClient.put(
                        `${CONFIG.GHL.BASE_URL}/contacts/${contactId}`,
                        updatePayload,
                        {
                            headers: this.auth.getAuthHeaders(),
                            timeout: 20000
                        }
                    );
                }, {
                    circuitBreakerKey: 'GHL-ContactUpdate',
                    maxAttempts: 3,
                    baseDelayMs: 300, // Longer delay for update operations
                });
            }, {
                failureThreshold: 5, // Allow more failures for updates (less critical than reads)
                recoveryTimeoutMs: 45000 // 45 seconds recovery
            });

            console.log(`✅ Contact updated successfully: ${customFieldUpdates.length} fields`);
            
            return {
                fieldsUpdated: customFieldUpdates.length,
                success: true,
                updatedFields: customFieldUpdates.map(field => {
                    const fieldInfo = Object.values(this.fieldMappings).find(f => f.id === field.id);
                    return {
                        name: fieldInfo?.name || field.id,
                        value: field.value
                    };
                })
            };
            
        } catch (error) {
            console.error('❌ Failed to update contact:', error.response?.data || error.message);
            throw error;
        }
    }
}

/**
 * Contact ID extraction from VAPI call data
 */
class ContactExtractor {
    static extractContactId(call) {
        console.log('🔍 Extracting contact ID from VAPI call data...');
        
        // Method 1: From assistant overrides (most reliable - matches V1)
        if (call?.assistantOverrides?.variableValues?.contactId) {
            const contactId = call.assistantOverrides.variableValues.contactId;
            console.log(`✅ Found contact ID from assistant overrides: ${contactId}`);
            return contactId;
        }
        
        // Method 2: From artifact tool call results (fallback - matches V1)
        if (call?.artifact?.messages && Array.isArray(call.artifact.messages)) {
            for (const message of call.artifact.messages) {
                if (message.role === 'tool_call_result' && message.result) {
                    try {
                        const resultData = typeof message.result === 'string' 
                            ? JSON.parse(message.result) 
                            : message.result;
                        
                        if (resultData.id && message.name === 'create_contact') {
                            const contactId = resultData.id;
                            console.log(`✅ Found contact ID from create_contact result: ${contactId}`);
                            return contactId;
                        }
                    } catch (e) {
                        continue;
                    }
                }
            }
        }
        
        // Method 2: From call headers (fallback)
        // This would need to be implemented based on your specific VAPI setup
        
        console.log('❌ Could not extract contact ID from call data');
        return null;
    }
}

/**
 * Appointment booking handler
 */
class AppointmentManager {
    static async processAppointmentRequest(callData, contactId, authManager) {
        console.log('📅 Processing appointment request...');

        // Check if appointment was attempted in the call
        if (!callData.message?.artifact?.messages) {
            return { processed: false, reason: 'No messages found' };
        }

        // DIAGNOSTIC: Log all VAPI tool calls for analysis
        console.log('🔍 DIAGNOSTIC: Analyzing all VAPI tool calls...');
        callData.message.artifact.messages.forEach((message, index) => {
            if (message.name) {
                console.log(`📋 Tool ${index}: ${message.name} (${message.role})`);
                if (message.role === 'tool_call_result' && message.result) {
                    const resultPreview = typeof message.result === 'string'
                        ? message.result.substring(0, 200)
                        : JSON.stringify(message.result).substring(0, 200);
                    console.log(`   Result: ${resultPreview}...`);
                }
            }
        });
        
        let appointmentAttempted = false;
        let appointmentFailed = false;

        for (const message of callData.message.artifact.messages) {
            // Only check actual appointment creation tools (matching v2 behavior exactly)
            if (message.name === 'create_appointment' || message.name === 'ghl_create_event') {
                appointmentAttempted = true;

                if (message.role === 'tool_call_result') {
                    try {
                        const result = JSON.parse(message.result);
                        if (result.some(item => item.text?.includes('Error') || item.text?.includes('400'))) {
                            appointmentFailed = true;
                        }
                    } catch (e) {
                        appointmentFailed = true;
                    }
                }
            }
        }
        
        if (!appointmentAttempted) {
            return { processed: false, reason: 'No appointment requested' };
        }

        if (appointmentFailed) {
            console.log('⚠️ Appointment booking failed in VAPI - marking for follow-up');
            // Could implement retry logic here or flag for manual follow-up
            return {
                processed: true,
                success: false,
                reason: 'Appointment booking failed - requires follow-up'
            };
        }

        return { processed: true, success: true, reason: 'Appointment processed successfully' };
    }
}

/**
 * Phase 3 Observability & Monitoring Components
 * Added for performance tracking and production monitoring
 * Reference: https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics.html
 */

class MetricsCollector {
    /**
     * Send custom metrics to CloudWatch for API performance tracking
     * @param {string} metricName - Name of the metric (e.g., 'ParameterStoreLatency')
     * @param {number} value - Metric value in milliseconds
     * @param {string} unit - CloudWatch unit (e.g., 'Milliseconds')
     * @param {Object} dimensions - Additional metric dimensions
     */
    static async putMetric(metricName, value, unit = 'Milliseconds', dimensions = {}) {
        try {
            const params = {
                Namespace: 'VAPI-GHL-Integration',
                MetricData: [{
                    MetricName: metricName,
                    Value: value,
                    Unit: unit,
                    Timestamp: new Date(),
                    Dimensions: Object.entries(dimensions).map(([Name, Value]) => ({ Name, Value }))
                }]
            };

            await cloudWatchClient.send(new PutMetricDataCommand(params));

            // Keep existing logging for continuity
            console.log(`📊 Metric sent: ${metricName} = ${value}${unit === 'Milliseconds' ? 'ms' : ''}`);
        } catch (error) {
            // Non-blocking error - don't fail the function for metrics
            console.error('⚠️ Failed to send metric (non-blocking):', error.message);
        }
    }

    /**
     * Track API call performance with automatic metric submission
     * @param {string} apiName - Name of the API being called
     * @param {Function} apiCall - Async function that makes the API call
     * @returns {Object} - { result, duration }
     */
    static async trackApiCall(apiName, apiCall) {
        const startTime = Date.now();

        try {
            const result = await apiCall();
            const duration = Date.now() - startTime;

            // Send performance metric to CloudWatch
            await this.putMetric(`${apiName}Latency`, duration, 'Milliseconds', {
                'API': apiName,
                'Status': 'Success'
            });

            return { result, duration };
        } catch (error) {
            const duration = Date.now() - startTime;

            // Track failed API calls too
            await this.putMetric(`${apiName}Latency`, duration, 'Milliseconds', {
                'API': apiName,
                'Status': 'Error'
            });

            throw error; // Re-throw to preserve existing error handling
        }
    }
}

/**
 * Enterprise-grade Resilience Manager
 * Implements AWS standard retry patterns with exponential backoff and circuit breaker
 *
 * Reference: https://docs.aws.amazon.com/general/latest/gr/api-retries.html
 * - Uses "standard" retry mode (recommended for multi-tenant applications)
 * - Implements truncated exponential backoff with jitter
 * - Circuit breaker pattern prevents cascade failures
 */
class ResilienceManager {
    static circuitBreakers = new Map();

    /**
     * Circuit breaker states
     */
    static CIRCUIT_STATE = {
        CLOSED: 'CLOSED',       // Normal operation
        OPEN: 'OPEN',           // Failing fast
        HALF_OPEN: 'HALF_OPEN'  // Testing recovery
    };

    /**
     * Retry with AWS standard exponential backoff pattern
     * @param {Function} operation - Async operation to retry
     * @param {Object} options - Retry configuration
     * @returns {Promise} - Operation result
     */
    static async retryWithBackoff(operation, options = {}) {
        const config = {
            maxAttempts: 3,           // AWS default
            baseDelayMs: 100,         // Base delay
            maxDelayMs: 20000,        // AWS max backoff (20 seconds)
            jitterFactor: 0.1,        // Add randomness
            retryableErrors: ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND'],
            retryableStatusCodes: [429, 502, 503, 504], // Rate limit and server errors
            ...options
        };

        let lastError;

        for (let attempt = 1; attempt <= config.maxAttempts; attempt++) {
            try {
                const result = await operation();

                // Success - reset any circuit breaker on successful operation
                if (config.circuitBreakerKey) {
                    this.recordSuccess(config.circuitBreakerKey);
                }

                return result;
            } catch (error) {
                lastError = error;

                // Check if error is retryable
                if (!this.isRetryableError(error, config)) {
                    throw error;
                }

                // Don't wait after the last attempt
                if (attempt === config.maxAttempts) {
                    break;
                }

                // Calculate delay with exponential backoff + jitter
                const exponentialDelay = Math.min(
                    config.baseDelayMs * Math.pow(2, attempt - 1),
                    config.maxDelayMs
                );

                // Add jitter to prevent thundering herd
                const jitter = exponentialDelay * config.jitterFactor * Math.random();
                const delayMs = exponentialDelay + jitter;

                console.log(`⚠️ Retry attempt ${attempt}/${config.maxAttempts} after ${Math.round(delayMs)}ms delay`);

                // Track retry metrics
                if (config.circuitBreakerKey) {
                    await MetricsCollector.putMetric('APIRetryAttempt', 1, 'Count', {
                        'API': config.circuitBreakerKey,
                        'Attempt': attempt.toString(),
                        'ErrorType': this.getErrorType(error)
                    });
                }

                await this.delay(delayMs);
            }
        }

        // Record failure for circuit breaker
        if (config.circuitBreakerKey) {
            this.recordFailure(config.circuitBreakerKey);
        }

        throw lastError;
    }

    /**
     * Circuit breaker wrapper for API operations
     * @param {string} key - Unique identifier for the circuit
     * @param {Function} operation - Operation to execute
     * @param {Object} options - Circuit breaker configuration
     */
    static async withCircuitBreaker(key, operation, options = {}) {
        const config = {
            failureThreshold: 5,      // Open after 5 failures
            recoveryTimeoutMs: 30000, // 30 seconds before trying again
            successThreshold: 2,      // Close after 2 successes in half-open
            ...options
        };

        const circuit = this.getCircuitBreaker(key, config);

        // Check circuit state
        if (circuit.state === this.CIRCUIT_STATE.OPEN) {
            if (Date.now() - circuit.lastFailureTime < config.recoveryTimeoutMs) {
                const error = new Error(`Circuit breaker OPEN for ${key}. Failing fast.`);
                error.code = 'CIRCUIT_BREAKER_OPEN';
                throw error;
            } else {
                // Try to recover - move to half-open
                circuit.state = this.CIRCUIT_STATE.HALF_OPEN;
                console.log(`🔄 Circuit breaker for ${key} moving to HALF-OPEN state`);
            }
        }

        try {
            const result = await operation();

            if (circuit.state === this.CIRCUIT_STATE.HALF_OPEN) {
                circuit.successCount++;
                if (circuit.successCount >= config.successThreshold) {
                    circuit.state = this.CIRCUIT_STATE.CLOSED;
                    circuit.failureCount = 0;
                    circuit.successCount = 0;
                    console.log(`✅ Circuit breaker for ${key} CLOSED - service recovered`);
                }
            }

            return result;
        } catch (error) {
            circuit.failureCount++;
            circuit.lastFailureTime = Date.now();

            if (circuit.failureCount >= config.failureThreshold) {
                circuit.state = this.CIRCUIT_STATE.OPEN;
                circuit.successCount = 0;
                console.log(`❌ Circuit breaker for ${key} OPENED - service failing`);

                // Track circuit breaker events
                await MetricsCollector.putMetric('CircuitBreakerOpen', 1, 'Count', {
                    'Service': key,
                    'FailureCount': circuit.failureCount.toString()
                });
            }

            throw error;
        }
    }

    /**
     * Get or create circuit breaker for a service
     */
    static getCircuitBreaker(key, config) {
        if (!this.circuitBreakers.has(key)) {
            this.circuitBreakers.set(key, {
                state: this.CIRCUIT_STATE.CLOSED,
                failureCount: 0,
                successCount: 0,
                lastFailureTime: 0,
                config
            });
        }
        return this.circuitBreakers.get(key);
    }

    /**
     * Record success for circuit breaker
     */
    static recordSuccess(key) {
        const circuit = this.circuitBreakers.get(key);
        if (circuit && circuit.state === this.CIRCUIT_STATE.CLOSED) {
            circuit.failureCount = Math.max(0, circuit.failureCount - 1);
        }
    }

    /**
     * Record failure for circuit breaker
     */
    static recordFailure(key) {
        const circuit = this.circuitBreakers.get(key);
        if (circuit) {
            circuit.failureCount++;
            circuit.lastFailureTime = Date.now();
        }
    }

    /**
     * Check if error is retryable based on AWS patterns
     */
    static isRetryableError(error, config) {
        // Network-level errors (always retryable)
        if (config.retryableErrors.some(code => error.code === code || error.message?.includes(code))) {
            return true;
        }

        // HTTP status codes
        if (error.response?.status && config.retryableStatusCodes.includes(error.response.status)) {
            return true;
        }

        // AWS SDK specific errors
        if (error.code === 'NetworkingError' || error.code === 'TimeoutError') {
            return true;
        }

        return false;
    }

    /**
     * Get error type for metrics
     */
    static getErrorType(error) {
        if (error.response?.status) {
            return `HTTP_${error.response.status}`;
        }
        if (error.code) {
            return error.code;
        }
        return 'UNKNOWN';
    }

    /**
     * Utility delay function
     */
    static delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

/**
 * Enterprise Multi-Webhook Architecture Router
 * Handles multiple VAPI webhook event types with specialized processors
 *
 * Reference: https://docs.vapi.ai/server-url/events
 * Supported Events:
 * - assistant-request: Dynamic assistant retrieval (requires response within 7.5s)
 * - conversation-update: Real-time conversation state changes
 * - function-call: Tool/function execution requests
 * - end-of-call-report: Call completion summary (current implementation)
 * - status-update: Call status changes
 * - transcript: Real-time speech transcription
 * - transfer-destination-request: Call transfer requests
 */
class WebhookRouter {
    static SUPPORTED_EVENTS = {
        'assistant-request': 'AssistantRequestHandler',
        'conversation-update': 'ConversationUpdateHandler',
        'function-call': 'FunctionCallHandler',
        'end-of-call-report': 'EndOfCallReportHandler',
        'status-update': 'StatusUpdateHandler',
        'transcript': 'TranscriptHandler',
        'transfer-destination-request': 'TransferRequestHandler',
        'hang': 'HangHandler'
    };

    /**
     * Route webhook event to appropriate handler
     * @param {Object} payload - VAPI webhook payload
     * @param {Object} context - Request context (headers, etc.)
     * @returns {Promise<Object>} - Handler response
     */
    static async routeEvent(payload, context = {}) {
        const eventType = payload.message?.type;

        if (!eventType) {
            console.log('⚠️ No event type found in webhook payload');
            return this.createResponse(400, 'Invalid webhook payload: missing event type');
        }

        console.log(`🎯 Routing webhook event: ${eventType}`);

        // Track webhook routing metrics
        await MetricsCollector.putMetric('WebhookEventReceived', 1, 'Count', {
            'EventType': eventType,
            'Source': 'VAPI'
        });

        if (!this.SUPPORTED_EVENTS[eventType]) {
            console.log(`ℹ️ Unsupported event type: ${eventType} - adding to expansion roadmap`);

            // Track unsupported events for future expansion
            await MetricsCollector.putMetric('WebhookEventUnsupported', 1, 'Count', {
                'EventType': eventType
            });

            return this.createResponse(200, `Event type '${eventType}' received but not yet implemented`);
        }

        try {
            // Route to appropriate handler with resilience patterns
            const handlerName = this.SUPPORTED_EVENTS[eventType];
            const handler = this.getHandler(handlerName);

            const result = await ResilienceManager.retryWithBackoff(async () => {
                return await handler.process(payload, context);
            }, {
                maxAttempts: 2, // Webhooks need fast response
                baseDelayMs: 100,
                circuitBreakerKey: `WebhookHandler-${eventType}`
            });

            // Track successful processing
            await MetricsCollector.putMetric('WebhookEventProcessed', 1, 'Count', {
                'EventType': eventType,
                'Status': 'Success'
            });

            return result;

        } catch (error) {
            console.error(`❌ Error processing ${eventType} webhook:`, error.message);

            // Track processing errors
            await MetricsCollector.putMetric('WebhookEventProcessed', 1, 'Count', {
                'EventType': eventType,
                'Status': 'Error'
            });

            // Structured error logging
            StructuredLogger.log('ERROR', `Webhook processing failed: ${eventType}`, {
                eventType,
                error: error.message,
                callId: payload.message?.call?.id
            });

            return this.createResponse(500, 'Webhook processing failed', { error: error.message });
        }
    }

    /**
     * Get handler instance for event type
     */
    static getHandler(handlerName) {
        switch (handlerName) {
            case 'EndOfCallReportHandler':
                return EndOfCallReportHandler;
            case 'AssistantRequestHandler':
                return AssistantRequestHandler;
            case 'ConversationUpdateHandler':
                return ConversationUpdateHandler;
            case 'FunctionCallHandler':
                return FunctionCallHandler;
            case 'StatusUpdateHandler':
                return StatusUpdateHandler;
            case 'TranscriptHandler':
                return TranscriptHandler;
            case 'TransferRequestHandler':
                return TransferRequestHandler;
            case 'HangHandler':
                return HangHandler;
            default:
                throw new Error(`Unknown handler: ${handlerName}`);
        }
    }

    /**
     * Create standardized webhook response
     */
    static createResponse(statusCode, message, data = {}) {
        return {
            statusCode,
            headers: {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'POST',
                'Access-Control-Allow-Headers': 'Content-Type, x-vapi-signature'
            },
            body: JSON.stringify({
                message,
                timestamp: new Date().toISOString(),
                ...data
            })
        };
    }
}

/**
 * End-of-Call Report Handler (Current Implementation)
 * Processes call completion webhooks with contact updates
 * This handler delegates to the existing comprehensive processing logic
 */
class EndOfCallReportHandler {
    static async process(payload, context) {
        console.log(`📞 End-of-call report routed to specialized handler for call ID: ${payload.message.call?.id || 'unknown'}`);

        // This handler signals that processing should continue with existing logic
        // We return a special marker to indicate routing success but continuation needed
        return {
            routeSuccess: true,
            handler: 'EndOfCallReportHandler',
            continueProcessing: true,
            message: 'End-of-call report routed successfully - continuing with existing processing'
        };
    }
}

/**
 * Assistant Request Handler
 * Handles dynamic assistant retrieval during calls
 * CRITICAL: Must respond within 7.5 seconds per VAPI requirements
 */
class AssistantRequestHandler {
    static async process(payload, context) {
        console.log('🤖 Processing assistant request');

        // Fast response required - simplified processing
        return WebhookRouter.createResponse(200, 'Assistant request processed', {
            assistantId: payload.message?.call?.assistantId || 'default-assistant',
            response_time_ms: Date.now()
        });
    }
}

/**
 * Conversation Update Handler
 * Handles real-time conversation state changes
 */
class ConversationUpdateHandler {
    static async process(payload, context) {
        console.log('💬 Processing conversation update');

        // Track conversation metrics
        await MetricsCollector.putMetric('ConversationUpdate', 1, 'Count', {
            'CallId': payload.message?.call?.id || 'unknown'
        });

        return WebhookRouter.createResponse(200, 'Conversation update processed');
    }
}

/**
 * Function Call Handler
 * Handles tool/function execution requests during calls
 */
class FunctionCallHandler {
    static async process(payload, context) {
        console.log('🔧 Processing function call request');

        const functionName = payload.message?.functionCall?.name;
        console.log(`⚙️ Function requested: ${functionName}`);

        return WebhookRouter.createResponse(200, 'Function call processed', {
            function: functionName,
            result: 'Function execution placeholder'
        });
    }
}

/**
 * Status Update Handler
 * Handles call status change notifications
 */
class StatusUpdateHandler {
    static async process(payload, context) {
        const status = payload.message?.status;
        console.log(`📊 Processing status update: ${status}`);

        return WebhookRouter.createResponse(200, 'Status update processed', { status });
    }
}

/**
 * Transcript Handler
 * Handles real-time speech transcription events
 */
class TranscriptHandler {
    static async process(payload, context) {
        console.log('📝 Processing transcript update');

        const transcript = payload.message?.transcript;
        if (transcript) {
            console.log(`🎙️ Transcript: ${transcript.substring(0, 100)}...`);
        }

        return WebhookRouter.createResponse(200, 'Transcript processed');
    }
}

/**
 * Transfer Request Handler
 * Handles call transfer destination requests
 */
class TransferRequestHandler {
    static async process(payload, context) {
        console.log('📞 Processing transfer request');

        return WebhookRouter.createResponse(200, 'Transfer request processed', {
            transferApproved: false,
            reason: 'Transfer logic not implemented'
        });
    }
}

/**
 * Hang Handler
 * Handles call hang/disconnect notifications
 */
class HangHandler {
    static async process(payload, context) {
        console.log('📞 Processing hang notification');

        return WebhookRouter.createResponse(200, 'Hang notification processed');
    }
}

class StructuredLogger {
    /**
     * Log structured JSON data alongside existing console.log
     * Preserves current logging while adding structured data for parsing
     * @param {string} level - Log level (INFO, ERROR, WARN)
     * @param {string} message - Human readable message
     * @param {Object} data - Structured data for parsing
     * @param {Object} metrics - Performance metrics
     */
    static log(level, message, data = {}, metrics = {}) {
        // Keep existing console.log behavior for continuity
        const timestamp = new Date().toISOString();

        // Structured log entry for automated parsing
        const structuredLog = {
            timestamp,
            level,
            message,
            component: 'vapi-ghl-integration',
            version: '3.0-observability',
            ...data,
            metrics
        };

        // Output structured JSON on separate line for log parsing
        console.log(`STRUCTURED_LOG: ${JSON.stringify(structuredLog)}`);
    }

    /**
     * Log API performance data
     * @param {string} apiName - Name of API
     * @param {number} duration - Duration in milliseconds
     * @param {boolean} success - Whether call succeeded
     * @param {Object} additionalData - Extra context data
     */
    static logApiPerformance(apiName, duration, success, additionalData = {}) {
        this.log('INFO', `API Performance: ${apiName}`, {
            api: apiName,
            duration_ms: duration,
            success,
            ...additionalData
        }, {
            api_latency: duration,
            api_success_rate: success ? 1 : 0
        });
    }

    /**
     * Log business metrics (field extractions, contact updates, etc.)
     * @param {string} operation - Business operation name
     * @param {Object} businessData - Business-specific data
     */
    static logBusinessMetric(operation, businessData) {
        this.log('INFO', `Business Metric: ${operation}`, {
            operation,
            business_data: businessData
        });
    }
}

/**
 * Note creation utility
 */
async function createContactNote(contactId, noteBody, authManager) {
    try {
        console.log('📤 Creating note for contact:', contactId);

        // Apply resilience patterns with graceful degradation for notes (non-critical)
        const response = await ResilienceManager.retryWithBackoff(async () => {
            return await httpClient.post(`${CONFIG.GHL.BASE_URL}/contacts/${contactId}/notes`, {
                body: noteBody
            }, {
                headers: authManager.getAuthHeaders(),
                timeout: 15000
            });
        }, {
            maxAttempts: 2, // Fewer retries for non-critical operations
            baseDelayMs: 500, // Longer delay since it's non-critical
            circuitBreakerKey: 'GHL-NoteCreation'
        });
        
        console.log('📄 Note created successfully');
        return response.data;
    } catch (error) {
        console.error('❌ Error creating contact note:', error.response?.data || error.message);
        // Don't throw - note creation failure shouldn't break the whole process
        return null;
    }
}

/**
 * Main Lambda handler
 */
exports.handler = async function(event) {
    console.log('🚀 VAPI-GoHighLevel Integration Lambda - Processing event...');
    
    try {
        // VAPI webhook signature validation
        if (event.headers && event.body) {
            const signature = event.headers['x-vapi-signature'];
            const vapiSecret = event.headers['x-vapi-secret'];

            if (signature) {
                console.log('🔍 Retrieving VAPI secret token from Secrets Manager...');
                const secretToken = await SecretsManager.getSecret('vapi-ghl-integration/vapi-secret-token');
                console.log('🔐 Validating VAPI webhook signature...');
                // VAPI uses SHA256 HMAC signature validation
                const crypto = await import('crypto');
                const expectedSignature = 'sha256=' + crypto.createHmac('sha256', secretToken)
                    .update(event.body, 'utf8')
                    .digest('hex');

                if (signature !== expectedSignature) {
                    console.error('❌ Invalid VAPI webhook signature');
                    return {
                        statusCode: 401,
                        body: JSON.stringify({ error: 'Invalid webhook signature' })
                    };
                }
                console.log('✅ VAPI webhook signature validated');
            } else if (vapiSecret) {
                console.log('🔍 Found X-Vapi-Secret header, retrieving token from Secrets Manager...');
                const secretToken = await SecretsManager.getSecret('vapi-ghl-integration/vapi-secret-token');
                console.log('🔐 Validating VAPI secret header...');

                if (vapiSecret !== secretToken) {
                    console.error('❌ Invalid VAPI secret header');
                    return {
                        statusCode: 401,
                        body: JSON.stringify({ error: 'Invalid webhook secret' })
                    };
                }
                console.log('✅ VAPI secret header validated');
            } else {
                // Log when no VAPI authentication headers are present (security visibility)
                console.log('⚠️ No VAPI authentication headers found (x-vapi-signature or x-vapi-secret)');
                console.log('🔍 Proceeding with webhook processing (VAPI signature header known to be missing)');
            }
        }
        
        // Parse event
        let payload;
        if (typeof event.body === 'string') {
            payload = JSON.parse(event.body);
        } else {
            payload = event.body || event;
        }
        
        // Route webhook to appropriate handler using multi-webhook architecture
        // For end-of-call-report, continue with existing processing logic to preserve VAPI tools
        if (payload.message?.type !== 'end-of-call-report') {
            const routingResult = await WebhookRouter.routeEvent(payload, { headers: event.headers });
            return routingResult;
        }
        
        console.log(`📞 Processing end-of-call report for call ID: ${payload.message.call?.id || 'unknown'}`);
        
        // Extract contact ID (pass call object like V1)
        const call = payload.message.call;
        const contactId = ContactExtractor.extractContactId(call);
        if (!contactId) {
            console.error('❌ Could not extract contact ID - cannot process call');
            return {
                statusCode: 400,
                headers: {
                    'Content-Type': 'application/json',
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Allow-Methods': 'POST',
                    'Access-Control-Allow-Headers': 'Content-Type, x-vapi-signature'
                },
                body: JSON.stringify({ error: 'Could not extract contact ID from call data' })
            };
        }
        
        // Initialize services with observability tracking
        const authManager = new GHLAuth();

        // Track PIT token retrieval performance (560ms baseline from metrics)
        const { result: tokenResult, duration: tokenDuration } = await MetricsCollector.trackApiCall('ParameterStore', async () => {
            return await authManager.getValidToken();
        });

        const fieldsManager = new GHLFieldsManager(authManager);

        // Track GHL custom fields loading (220ms baseline for 39 fields)
        const { result: fieldsResult, duration: fieldsDuration } = await MetricsCollector.trackApiCall('GHLCustomFields', async () => {
            return await fieldsManager.initialize();
        });
        
        // Extract and update fields
        const extractor = new FieldExtractor();
        const extractedData = extractor.extractFromCall(payload);

        // Log business metric for field extraction
        StructuredLogger.logBusinessMetric('FieldExtraction', {
            contact_id: contactId,
            fields_extracted: Object.keys(extractedData).length,
            call_id: payload.message.call?.id
        });

        // Track contact update performance (416ms baseline for 10 field updates)
        const { result: updateResult, duration: updateDuration } = await MetricsCollector.trackApiCall('GHLContactUpdate', async () => {
            return await fieldsManager.updateContactFields(contactId, extractedData);
        });
        
        // Create contact note with detailed recording URL extraction
        console.log('🔍 Checking for audio recording URL in payload...');

        // Extract recording URL from VAPI end-of-call report
        // Prioritize mono recordings for business use (smaller files, adequate quality)
        const recordingUrl =
            payload.message?.artifact?.recordingUrl ||                    // Primary mono path
            payload.message?.artifact?.recording?.mono?.combinedUrl ||   // Fallback mono path
            payload.message?.artifact?.recording?.url ||                 // Legacy path
            null;

        if (recordingUrl) {
            console.log('✅ Found recording URL:', recordingUrl);
        } else {
            console.log('📋 No recording URL found in any VAPI artifact paths');
        }
        
        // Generate enhanced note with confidence scores for business intelligence
        const extractionMetadata = extractedData._extractionMetadata || {};
        const avgConfidence = extractionMetadata ?
            Math.round(Object.values(extractionMetadata).reduce((sum, meta) => sum + meta.confidence, 0) / Object.keys(extractionMetadata).length) : 0;

        const callSummary = `VAPI Call Summary - ${new Date().toLocaleDateString()}
📊 Data Quality Score: ${avgConfidence}% (${avgConfidence >= 80 ? 'HIGH' : avgConfidence >= 60 ? 'GOOD' : 'NEEDS REVIEW'})

${extractedData.callSummary || 'Call completed'}

🎯 Extracted Information (with confidence scores):
${Object.entries(extractedData)
  .filter(([key]) => key !== 'callSummary' && key !== 'lastContact' && key !== '_extractionMetadata')
  .map(([key, value]) => {
    const meta = extractionMetadata[key];
    const confidenceIcon = meta ?
        (meta.confidence >= 90 ? '🎯' :
         meta.confidence >= 75 ? '✅' :
         meta.confidence >= 60 ? '⚠️' : '❓') : '📝';
    const confidenceText = meta ? ` (${meta.confidence}%)` : '';
    return `${confidenceIcon} ${key}: ${value}${confidenceText}`;
  })
  .join('\n')}

📞 Call Details:
Call ID: ${payload.message.call?.id || 'unknown'}${recordingUrl ? `
🎧 Audio Recording: ${recordingUrl}` : ''}

${avgConfidence < 60 ? '\n⚠️ Note: Some fields have low confidence scores and may need manual review.' : ''}`;

        // Track note creation performance (329ms baseline)
        await MetricsCollector.trackApiCall('GHLNoteCreation', async () => {
            return await createContactNote(contactId, callSummary, authManager);
        });

        // Process appointment
        const appointmentResult = await AppointmentManager.processAppointmentRequest(
            payload,
            contactId,
            authManager
        );

        // Note: v2 version does not create additional appointment status notes
        // Appointment success/failure is already captured in the main call summary

        // Success response with structured logging
        console.log('✅ End-of-call processing completed successfully');

        // Log overall workflow performance
        StructuredLogger.logBusinessMetric('WorkflowComplete', {
            contact_id: contactId,
            call_id: payload.message.call?.id,
            fields_updated: updateResult.fieldsUpdated,
            update_success: updateResult.success,
            appointment_processed: appointmentResult.processed,
            appointment_success: appointmentResult.success || false,
            performance_metrics: {
                token_retrieval_ms: tokenDuration,
                fields_loading_ms: fieldsDuration,
                contact_update_ms: updateDuration
            }
        });
        
        return {
            statusCode: 200,
            headers: {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'POST',
                'Access-Control-Allow-Headers': 'Content-Type, x-vapi-signature'
            },
            body: JSON.stringify({
                message: 'End-of-call report processed successfully',
                contactId: contactId,
                fieldsUpdated: updateResult.fieldsUpdated,
                fieldsSuccess: updateResult.success,
                appointmentProcessed: appointmentResult.processed,
                appointmentSuccess: appointmentResult.success || false
            })
        };
        
    } catch (error) {
        console.error('❌ Error processing webhook:', error);

        // Log error with structured data
        StructuredLogger.log('ERROR', 'Webhook processing failed', {
            error_message: error.message,
            error_stack: error.stack,
            event_body: event.body ? 'present' : 'missing'
        });
        
        return {
            statusCode: 500,
            headers: {
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'POST',
                'Access-Control-Allow-Headers': 'Content-Type, x-vapi-signature'
            },
            body: JSON.stringify({
                error: 'Internal server error',
                message: error.message
            })
        };
    }
}