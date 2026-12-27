// Plain C interface to the UEFITool engine. One WebAssembly instance handles one image.

#include <stdint.h>
#include <new>
#include <string>
#include <vector>

#include "basetypes.h"
#include "ustring.h"
#include "ubytearray.h"
#include "types.h"
#include "treemodel.h"
#include "ffsparser.h"
#include "ffsreport.h"
#include "databases.h"
#include "messages.h"
#include "records.h"
#include "utility.h"
#include "bytereader.h"
#include "aptio_hooks.h"

#define EXPORT(name) extern "C" __attribute__((export_name(#name), used))

namespace {

enum : uint32_t {
    FlagInImage = 1,
    FlagCompressed = 2,
    FlagHasGuid = 4,
};

// Read by src/unpack.ts as 16 little-endian 32-bit values
struct NodeRecord {
    uint32_t parent;
    uint32_t base;
    uint32_t flags;
    uint32_t types; // type | subtype << 8
    uint32_t headerSize;
    uint32_t bodySize;
    uint32_t tailSize;
    uint32_t unpackedSize;
    uint8_t guid[16];
    uint32_t nameOffset;
    uint32_t nameSize;
    uint32_t textOffset;
    uint32_t textSize;
};
static_assert(sizeof(NodeRecord) == 64, "NodeRecord is read by the host");

enum DataKind : uint32_t { DataHeader = 0, DataBody = 1, DataTail = 2, DataUnpacked = 3 };

UByteArray* input = nullptr;
TreeModel* model = nullptr;
FfsParser* parser = nullptr;
std::vector<UModelIndex> items;
std::vector<NodeRecord> nodes;
std::string strings;
std::string scratch;

void append(std::string & target, const UString & text)
{
    target.append(text.toLocal8Bit(), (size_t)text.size());
}

bool nodeGuid(const UModelIndex & index, EFI_GUID & guid)
{
    switch (model->type(index)) {
        case Types::Volume: {
            VOLUME_RECORD volume = { };
            if (model->record(index, volume) && volume.hasExtendedHeader) {
                guid = volume.extendedHeaderGuid;
                return true;
            }
            // Without a name of its own a volume has only the GUID of its file system, at offset 10h
            const UByteArray header = model->header(index);
            return ByteReader(header).read(0x10, guid);
        }
        case Types::File: {
            FILE_RECORD file = { };
            if (!model->record(index, file))
                return false;
            guid = file.guid;
            return true;
        }
        case Types::Section: {
            FREEFORM_GUIDED_SECTION_RECORD freeform = { };
            if (model->record(index, freeform)) {
                guid = freeform.guid;
                return true;
            }
            GUIDED_SECTION_RECORD guided = { };
            if (model->record(index, guided)) {
                guid = guided.guid;
                return true;
            }
            return false;
        }
        case Types::NvarEntry:
            // The name is the GUID of the variable, also for entries that inherit it through a link
            return ustringToGuid(model->name(index), guid);
        default: return false;
    }
}

void addNode(const UModelIndex & index, const uint32_t parent)
{
    NodeRecord node = { };
    node.parent = parent;
    node.flags = (model->inImage(index) ? FlagInImage : 0) | (model->compressed(index) ? FlagCompressed : 0);
    node.base = (node.flags & FlagInImage) ? model->base(index) : 0;
    node.types = model->type(index) | (uint32_t)model->subtype(index) << 8;
    node.headerSize = model->headerSize(index);
    node.bodySize = model->bodySize(index);
    node.tailSize = model->tailSize(index);
    node.unpackedSize = (uint32_t)model->uncompressedData(index).size();
    EFI_GUID guid = { };
    if (nodeGuid(index, guid)) {
        node.flags |= FlagHasGuid;
        memcpy(node.guid, &guid, sizeof(node.guid));
    }
    const UString name = model->name(index);
    node.nameOffset = (uint32_t)strings.size();
    node.nameSize = (uint32_t)name.size();
    append(strings, name);
    const UString text = model->text(index);
    node.textOffset = (uint32_t)strings.size();
    node.textSize = (uint32_t)text.size();
    append(strings, text);

    const uint32_t id = (uint32_t)nodes.size();
    nodes.push_back(node);
    items.push_back(index);
    // The engine stops at 64 levels, so the recursion is bounded
    const int count = model->rowCount(index);
    for (int i = 0; i < count; i++)
        addNode(model->index(i, 0, index), id);
}

uint32_t giveScratch(uint32_t* size)
{
    *size = (uint32_t)scratch.size();
    return (uint32_t)(uintptr_t)scratch.data();
}

} // namespace

// The buffer for the image, which the host fills before aptio_parse
EXPORT(aptio_input) uint8_t* aptio_input(uint32_t size)
{
    std::set_new_handler(aptio_out_of_memory);
    input = new UByteArray((size_t)size, '\0');
    return reinterpret_cast<uint8_t*>(input->data());
}

// Optional: names for GUIDs, as text lines "GUID,name"
EXPORT(aptio_guid_names) void aptio_guid_names(const char* text, uint32_t size)
{
    // The patched engine takes the text itself where it had a path
    initGuidDatabase(UString(text, (int)size));
}

EXPORT(aptio_alloc) void* aptio_alloc(uint32_t size)
{
    return malloc(size);
}

EXPORT(aptio_free) void aptio_free(void* block)
{
    free(block);
}

// Returns a USTATUS, 0 for success. A tree can exist even when it fails
EXPORT(aptio_parse) uint32_t aptio_parse()
{
    if (!input || model)
        return U_INVALID_PARAMETER;
    model = new TreeModel();
    parser = new FfsParser(model);
    const USTATUS status = parser->parse(*input);
    const int count = model->rowCount();
    for (int i = 0; i < count; i++)
        addNode(model->index(i, 0), 0xFFFFFFFF);
    return (uint32_t)status;
}

EXPORT(aptio_status_text) uint32_t aptio_status_text(uint32_t status, uint32_t* size)
{
    scratch.clear();
    append(scratch, errorCodeToUString(status));
    return giveScratch(size);
}

EXPORT(aptio_nodes) uint32_t aptio_nodes(uint32_t* count)
{
    *count = (uint32_t)nodes.size();
    return (uint32_t)(uintptr_t)nodes.data();
}

EXPORT(aptio_strings) uint32_t aptio_strings(uint32_t* size)
{
    *size = (uint32_t)strings.size();
    return (uint32_t)(uintptr_t)strings.data();
}

EXPORT(aptio_type_name) uint32_t aptio_type_name(uint32_t type, uint32_t* size)
{
    scratch.clear();
    append(scratch, itemTypeToUString((UINT8)type));
    return giveScratch(size);
}

EXPORT(aptio_subtype_name) uint32_t aptio_subtype_name(uint32_t type, uint32_t subtype, uint32_t* size)
{
    scratch.clear();
    append(scratch, itemSubtypeToUString((UINT8)type, (UINT8)subtype));
    return giveScratch(size);
}

// The tree keeps the bytes, so the address stays valid as long as the instance lives
EXPORT(aptio_data) uint32_t aptio_data(uint32_t id, uint32_t kind, uint32_t* size)
{
    *size = 0;
    if (id >= items.size())
        return 0;
    UByteArray data;
    switch (kind) {
        case DataHeader:   data = model->header(items[id]); break;
        case DataBody:     data = model->body(items[id]); break;
        case DataTail:     data = model->tail(items[id]); break;
        case DataUnpacked: data = model->uncompressedData(items[id]); break;
        default:           return 0;
    }
    *size = (uint32_t)data.size();
    return (uint32_t)(uintptr_t)data.constData();
}

EXPORT(aptio_info) uint32_t aptio_info(uint32_t id, uint32_t* size)
{
    scratch.clear();
    if (id < items.size())
        append(scratch, model->info(items[id]));
    return giveScratch(size);
}

// The messages, each followed by a NUL
EXPORT(aptio_messages) uint32_t aptio_messages(uint32_t* size)
{
    scratch.clear();
    if (parser) {
        const std::vector<Message> messages = parser->getMessages();
        for (size_t i = 0; i < messages.size(); i++) {
            append(scratch, messageToUString(model, messages[i]));
            scratch.push_back('\0');
        }
    }
    return giveScratch(size);
}

EXPORT(aptio_report) uint32_t aptio_report(uint32_t* size)
{
    scratch.clear();
    if (model) {
        FfsReport report(model);
        const std::vector<UString> lines = report.generate(std::vector<UModelIndex>());
        for (size_t i = 0; i < lines.size(); i++) {
            append(scratch, lines[i]);
            scratch.push_back('\n');
        }
    }
    return giveScratch(size);
}

EXPORT(aptio_release_scratch) void aptio_release_scratch()
{
    std::string().swap(scratch);
}
