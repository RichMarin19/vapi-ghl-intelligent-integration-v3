# Changelog

All notable changes to the VAPI-GoHighLevel Integration will be documented in this file.

## [3.0.0] - 2025-09-28

### 🔧 Fixed
- **Call Attempt Counter**: Resolved issue where counter was stuck at 1
  - Root cause: Custom field was being reset/overwritten
  - Solution: Reverted to V2 note-counting approach (counts existing notes + 1)
  - Result: Now correctly shows total call attempts (e.g., 48 calls)

- **VAPI Appointment Tools**: Fixed "No available times found" error
  - Root cause: Added incorrect explicit parameter definitions to native GHL tools
  - Solution: Restored empty parameters configuration `{"properties":{},"type":"object"}`
  - Tools fixed:
    - `ghl_check_availability` (bf6c7bc8-99f8-4207-b4fe-9a25e24ad27b)
    - `ghl_create_event` (96991174-09ee-4772-89d6-0d546a12cfbc)
  - Result: Appointment booking functionality restored

### ✅ Verified
- Field extraction patterns working correctly (Timeline, Next Destination, etc.)
- Lambda webhook processing functional
- Contact updates successful
- Recording capture working
- End-to-end system tested with live call

### 🏗️ Technical Changes
- Maintained CommonJS module system for AWS Lambda compatibility
- Preserved all working field extraction confidence scoring
- Retained proper error handling and structured logging
- Kept existing GHL API integration patterns

### 📊 Performance
- Lambda execution time: ~2.3s average
- Memory usage: ~126MB (192MB allocated)
- Call processing success rate: 100% (verified)

## [2.x] - Previous Stable
- Working appointment booking with 100% success rate
- Basic field extraction patterns
- V2 note-counting approach for call attempts

## [1.x] - Legacy
- Initial VAPI-GHL integration implementation
- Basic webhook processing
- Foundation field extraction logic