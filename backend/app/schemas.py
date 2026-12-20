from pydantic import BaseModel, Field, ConfigDict, field_validator
from typing import Any, Literal


class SystemPromptTemplate(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    content: str = Field(max_length=20000)
    model_config = ConfigDict(extra="forbid")


class ProjectToolDefinition(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str | None = Field(default=None, max_length=4000)
    parameters: dict[str, Any]
    model_config = ConfigDict(extra="forbid")


class ProjectToolSet(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    tools: list[ProjectToolDefinition] = Field(max_length=128)
    model_config = ConfigDict(extra="forbid")


class AuthoringPresets(BaseModel):
    system_prompts: list[SystemPromptTemplate] = Field(default_factory=list, max_length=200)
    tool_sets: list[ProjectToolSet] = Field(default_factory=list, max_length=100)
    default_system_prompt_id: str | None = Field(default=None, max_length=80)
    default_tool_set_id: str | None = Field(default=None, max_length=80)
    model_config = ConfigDict(extra="forbid")

    @field_validator("system_prompts")
    @classmethod
    def unique_prompt_ids(cls, items):
        if len({item.id for item in items}) != len(items):
            raise ValueError("System prompt template ids must be unique")
        return items

    @field_validator("tool_sets")
    @classmethod
    def unique_tool_set_ids_and_names(cls, items):
        if len({item.id for item in items}) != len(items):
            raise ValueError("Tool set ids must be unique")
        for item in items:
            names = [tool.name for tool in item.tools]
            if len(set(names)) != len(names):
                raise ValueError("Tool names must be unique within each tool set")
        return items

    @field_validator("default_system_prompt_id")
    @classmethod
    def valid_default_prompt(cls, value, info):
        items = info.data.get("system_prompts", [])
        if value is not None and value not in {item.id for item in items}:
            raise ValueError("Default system prompt must reference an existing template")
        return value

    @field_validator("default_tool_set_id")
    @classmethod
    def valid_default_tool_set(cls, value, info):
        items = info.data.get("tool_sets", [])
        if value is not None and value not in {item.id for item in items}:
            raise ValueError("Default tool set must reference an existing set")
        return value


def validate_conversation_data(data: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError("Expected conversation object")
    messages = data.get("messages")
    if not isinstance(messages, list):
        raise ValueError("Expected object with messages array")
    if any(not isinstance(message, dict) for message in messages):
        raise ValueError("Messages must be objects")
    # `preference` is the persisted legacy spelling for DPO. Keep the common
    # prompt in messages, matching SFT, and store each continuation separately.
    raw_type = data.get("type", "sft")
    data_type = "dpo" if raw_type == "preference" else raw_type
    if data_type == "dpo":
        for key in ("chosen", "rejected"):
            if not isinstance(data.get(key), list):
                raise ValueError(f"DPO conversation requires {key} message array")
            if any(not isinstance(message, dict) for message in data[key]):
                raise ValueError(f"DPO {key} messages must be objects")
    elif data_type == "kto":
        if not isinstance(data.get("completion"), list):
            raise ValueError("KTO conversation requires completion message array")
        if any(not isinstance(message, dict) for message in data["completion"]):
            raise ValueError("KTO completion messages must be objects")
        if type(data.get("label")) is not bool:
            raise ValueError("KTO conversation requires boolean label")
    elif data_type == "rl" and not isinstance(data.get("answer"), str):
        raise ValueError("RL conversation requires answer text")
    return data


class Credentials(BaseModel):
    login: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    locale: Literal["en", "ru"] | None = None


class BootstrapCredentials(BaseModel):
    current_login: str
    current_password: str
    login: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=12, max_length=256)


class UserOut(BaseModel):
    id: str
    login: str
    role: str
    must_change_credentials: bool
    locale: str = "en"
    theme: str = "system"


class PreferencesUpdate(BaseModel):
    locale: str | None = Field(default=None, pattern="^(en|ru)$")
    theme: str | None = Field(default=None, pattern="^(light|dark|system)$")


class SessionOut(BaseModel):
    user: UserOut
    authenticated: bool = True
    csrf_token: str | None = None
    session_id: str


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=10000)
    dataset_type: str = Field(default="sft", pattern="^(sft|dpo|kto|rl)$")
    target_model_id: str = Field(default="", max_length=256)


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=10000)
    dataset_type: str | None = Field(default=None, pattern="^(sft|dpo|kto|rl)$")
    target_model_id: str | None = Field(default=None, max_length=256)
    authoring_presets: AuthoringPresets | None = None


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    description: str
    dataset_type: str
    target_model_id: str
    authoring_presets: AuthoringPresets = Field(default_factory=AuthoringPresets)
    owner_id: str | None
    created_at: str
    updated_at: str
    my_role: str
    version: int


class ProjectPage(BaseModel):
    items: list[ProjectOut]
    next_cursor: str | None


class MemberInput(BaseModel):
    login: str = Field(min_length=1, max_length=64)
    role: str = Field(pattern="^(co_owner|editor|reader)$")


class MemberOut(BaseModel):
    user_id: str
    login: str
    role: str


class OwnerTransfer(BaseModel):
    login: str = Field(min_length=1, max_length=64)


class ProjectOwnerTransfer(BaseModel):
    user_id: str = Field(min_length=1, max_length=128)


class ShareCreate(BaseModel):
    label: str = Field(min_length=1, max_length=160)
    role: str = Field(pattern="^(view|edit)$")
    expires_days: int = Field(ge=1, le=90)
    allow_export: bool = False


class ShareOut(BaseModel):
    id: str
    project_id: str
    label: str
    role: str
    allow_export: bool
    expires_at: str
    revoked_at: str | None = None
    token: str | None = None


class PresenceUpdate(BaseModel):
    tab_id: str = Field(min_length=1, max_length=128)
    guest_id: str | None = Field(default=None, max_length=64)
    display_name: str = Field(default="Guest", min_length=1, max_length=64)
    mode: str = Field(default="view", pattern="^(view|edit)$")
    conversation_id: str | None = None


class PresenceOut(BaseModel):
    id: str
    user_id: str | None
    guest_id: str | None = None
    display_name: str
    mode: str
    conversation_id: str | None
    last_seen_at: str


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=12, max_length=256)


class LoginChange(BaseModel):
    current_password: str
    login: str = Field(min_length=1, max_length=64)


class SessionInfo(BaseModel):
    id: str
    user_agent: str
    created_at: str
    last_seen_at: str
    expires_at: str
    current: bool


class AdminUserOut(BaseModel):
    id: str
    login: str
    role: str
    active: bool
    created_at: str


class BlockRequest(BaseModel):
    blocked: bool


class RegistrationSetting(BaseModel):
    enabled: bool


class ConversationCreate(BaseModel):
    data: dict[str, Any] = Field(default_factory=lambda: {"type": "sft", "messages": [], "split": "train", "tags": [], "flagged": False, "reviewed": False, "qualityScore": None, "qualityIssues": [], "meta": {}})
    status: str = "draft"

    @field_validator("data")
    @classmethod
    def validate_data(cls, value: dict[str, Any]) -> dict[str, Any]:
        return validate_conversation_data(value)


class ConversationWrite(BaseModel):
    lease_token: str
    expected_version: int = Field(ge=1)
    status: str
    data: dict[str, Any]

    @field_validator("data")
    @classmethod
    def validate_data(cls, value: dict[str, Any]) -> dict[str, Any]:
        return validate_conversation_data(value)


class LeaseOut(BaseModel):
    lease_token: str
    expires_at: str
    version: int


class LeaseRequest(BaseModel):
    lease_token: str | None = None


class LeaseRelease(BaseModel):
    lease_token: str


class RestoreRequest(BaseModel):
    version: int = Field(ge=1)
    lease_token: str
    expected_version: int = Field(ge=1)


class BulkConversationItem(BaseModel):
    id: str
    expected_version: int = Field(ge=1)


class BulkConversationsRequest(BaseModel):
    operation: str = Field(pattern="^(tags|split|trash|restore)$")
    items: list[BulkConversationItem] = Field(min_length=1, max_length=100)
    confirm: bool = False
    add_tags: list[str] = Field(default_factory=list, max_length=100)
    remove_tags: list[str] = Field(default_factory=list, max_length=100)
    split: str | None = Field(default=None, pattern="^(train|validation|test)$")


class BulkConversationResult(BaseModel):
    id: str
    state: str
    reason_code: str | None = None
    current_version: int | None = None


class BulkConversationsOut(BaseModel):
    results: list[BulkConversationResult]
    updated: int
    skipped: int


class ExportJobOptions(BaseModel):
    format: Literal["json", "jsonl", "axolotl", "trl", "llama-factory", "ms-swift", "unsloth", "openai-ft", "alpaca", "sharegpt"] = "jsonl"
    dataset_type: Literal["sft", "dpo", "kto", "rl"] = "sft"
    statuses: list[Literal["draft", "review", "ready"]] = Field(default_factory=lambda: ["ready"], max_length=3)
    conversation_ids: list[str] | None = Field(default=None, max_length=10000)
    split_files: bool = False
    include_reasoning: bool = True
    strip_prior_thinking: bool = False
    include_system: bool = True
    target_model_id: str | None = Field(default=None, max_length=256, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)?$")
    target_model_hf_id: str | None = Field(default=None, max_length=256, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)?$")
    template_family: Literal["chatml", "kimi-chatml", "llama3", "llama4", "gemma", "mistral-tekken", "deepseek", "harmony", "glm", "granite", "phi4", "phi4-mini"] | None = None
    reasoning_style: Literal["inline", "harmony"] | None = None
    think_delimiters: list[str] | None = Field(default=None, min_length=2, max_length=2)
    max_length: int = Field(default=4096, ge=128, le=32768)


class JobWarning(BaseModel):
    code: str
    detail: str
    detail_en: str | None = None
    detail_ru: str | None = None
    affected_count: int | None = Field(default=None, ge=0)
    sample_ids: list[str] | None = Field(default=None, max_length=5)


class JobInlineError(BaseModel):
    row: int
    code: str
    message: str


class JobReportOut(BaseModel):
    imported: int | None = None
    error_count: int = 0
    errors: list[JobInlineError] = Field(default_factory=list)
    warnings: list[JobWarning] = Field(default_factory=list)


class JobCreate(BaseModel):
    kind: str = Field(pattern="^(export|import)$")
    options: ExportJobOptions = Field(default_factory=ExportJobOptions)
    idempotency_key: str = Field(min_length=8, max_length=128)
    upload_id: str | None = None


class JobOut(BaseModel):
    id: str
    project_id: str
    kind: str
    state: str
    progress: int
    report: JobReportOut
    error_code: str | None
    created_at: str
    updated_at: str
    finished_at: str | None


class UploadOut(BaseModel):
    id: str
    filename: str
    size_bytes: int
    state: str


class JobReportPage(BaseModel):
    error_count: int
    errors: list[dict[str, Any]]
    next_cursor: int | None


class ConversationOut(BaseModel):
    id: str
    project_id: str
    status: str
    version: int
    data: dict[str, Any]
    created_at: str
    updated_at: str
    lease_token: str | None = None


class ConversationSummary(BaseModel):
    id: str
    project_id: str
    status: str
    version: int
    type: str
    preview: str
    created_at: str
    updated_at: str


class ConversationPage(BaseModel):
    items: list[ConversationSummary]
    next_cursor: str | None


class ProjectAnalytics(BaseModel):
    total: int
    by_status: dict[str, int]
    by_type: dict[str, int]


class HistoryEntry(BaseModel):
    version: int
    status: str
    data: dict[str, Any]
    author_user_id: str
    author_label: str
    created_at: str
