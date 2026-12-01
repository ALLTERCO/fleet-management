/** The grafana namespace and its method names, as clients send them. */
export const GRAFANA_RPC = {
    namespace: 'grafana',
    viewerVisible: true,
    method: {
        Describe: 'Describe',
        GetConfig: 'GetConfig',
        GetDashboard: 'GetDashboard'
    }
} as const;

/** The asset namespace, its stored config and its method names, as clients send them. */
export const ASSET_RPC = {
    namespace: 'asset',
    config: {viewer_visible: false},
    method: {
        Describe: 'Describe',
        Upload: 'Upload',
        ReadChunk: 'ReadChunk',
        List: 'List',
        SetLabel: 'SetLabel',
        Delete: 'Delete',
        MigrateImages: 'MigrateImages'
    }
} as const;

/** The fileTransfer namespace, its stored config and its method names, as clients send them. */
export const FILE_TRANSFER_RPC = {
    namespace: 'fileTransfer',
    config: {viewer_visible: false},
    method: {
        Describe: 'Describe',
        Begin: 'Begin',
        WriteChunk: 'WriteChunk',
        Get: 'Get',
        Finalize: 'Finalize',
        Cancel: 'Cancel',
        ReadChunk: 'ReadChunk'
    }
} as const;

/** The fleetMap namespace, its stored config and its method names, as clients send them. */
export const FLEET_MAP_RPC = {
    namespace: 'fleetMap',
    viewerVisible: true,
    config: {},
    method: {
        GetEnergySnapshot: 'GetEnergySnapshot',
        GetSignalSnapshot: 'GetSignalSnapshot',
        GetAlertSnapshot: 'GetAlertSnapshot'
    }
} as const;

/** The media namespace and its method names, as clients send them. */
export const MEDIA_RPC = {
    namespace: 'media',
    method: {
        Describe: 'Describe',
        BackgroundList: 'Background.List',
        BackgroundCreateUploadTicket: 'Background.CreateUploadTicket',
        BackgroundDelete: 'Background.Delete',
        ReportImageList: 'ReportImage.List',
        ReportImageAssign: 'ReportImage.Assign',
        ReportImageCreateUploadTicket: 'ReportImage.CreateUploadTicket',
        GetConfig: 'GetConfig',
        GetStatus: 'GetStatus',
        SetVolume: 'SetVolume',
        IncreaseVolume: 'IncreaseVolume',
        DecreaseVolume: 'DecreaseVolume',
        PlayerPlay: 'Player.Play',
        PlayerPause: 'Player.Pause',
        PlayerPlayOrPause: 'Player.PlayOrPause',
        PlayerStop: 'Player.Stop',
        PlayerNext: 'Player.Next',
        PlayerPrevious: 'Player.Previous',
        ListAudioAlbums: 'ListAudioAlbums',
        ListAudioArtists: 'ListAudioArtists',
        RadioStop: 'Radio.Stop',
        RadioPlayNextFavourite: 'Radio.PlayNextFavourite',
        RadioPlayPreviousFavourite: 'Radio.PlayPreviousFavourite',
        PutMedia: 'PutMedia',
        PlayerPlayAlert: 'Player.PlayAlert',
        RadioPlayFavourite: 'Radio.PlayFavourite',
        RadioListFavourites: 'Radio.ListFavourites',
        PlayerPlayRingtone: 'Player.PlayRingtone',
        PlayerPlayAudioClip: 'Player.PlayAudioClip',
        Delete: 'Delete',
        Reload: 'Reload',
        List: 'List'
    }
} as const;

/** The dashboard namespace, its stored config and its method names, as clients send them. */
export const DASHBOARD_RPC = {
    namespace: 'dashboard',
    viewerVisible: true,
    method: {
        Describe: 'Describe',
        List: 'List',
        Get: 'Get',
        GetSettings: 'GetSettings',
        SetSettings: 'SetSettings',
        Create: 'Create',
        Update: 'Update',
        Delete: 'Delete',
        DeleteBulk: 'DeleteBulk',
        AddItem: 'AddItem',
        UpdateItemSize: 'UpdateItemSize',
        RemoveItem: 'RemoveItem',
        ReorderItems: 'ReorderItems',
        Reorder: 'Reorder',
        GetUIConfig: 'GetUIConfig',
        ItemList: 'Item.List',
        ItemAdd: 'Item.Add',
        ItemAddBulk: 'Item.AddBulk',
        ItemUpdate: 'Item.Update',
        ItemRemove: 'Item.Remove',
        ItemReorder: 'Item.Reorder',
        ItemSetAll: 'Item.SetAll',
        TemplateList: 'Template.List',
        TemplateGet: 'Template.Get',
        TemplatePreview: 'Template.Preview',
        TemplateCreate: 'Template.Create',
        TemplateUpdate: 'Template.Update',
        TemplateDelete: 'Template.Delete',
        TemplateSaveFromDashboard: 'Template.SaveFromDashboard',
        GetDefault: 'GetDefault',
        SetDefault: 'SetDefault',
        ClearDefault: 'ClearDefault',
        ListPinned: 'ListPinned',
        Pin: 'Pin',
        Unpin: 'Unpin',
        ReorderPins: 'ReorderPins',
        Export: 'Export',
        Import: 'Import',
        Clone: 'Clone',
        ActivityList: 'Activity.List'
    }
} as const;

/** The location namespace and its method names, as clients send them. */
export const LOCATION_RPC = {
    namespace: 'location',
    viewerVisible: true,
    method: {
        Describe: 'Describe',
        FloorPlanCreateUploadTicket: 'FloorPlan.CreateUploadTicket',
        Create: 'Create',
        Update: 'Update',
        Delete: 'Delete',
        DeleteSubtree: 'DeleteSubtree',
        Get: 'Get',
        List: 'List',
        Children: 'Children',
        Descendants: 'Descendants',
        Path: 'Path',
        ListKinds: 'ListKinds',
        SearchPlaces: 'SearchPlaces',
        ReverseGeocode: 'ReverseGeocode',
        ListCountries: 'ListCountries',
        ListRegions: 'ListRegions',
        BackfillGeo: 'BackfillGeo',
        BackfillGeography: 'BackfillGeography',
        SignalHeatmap: 'SignalHeatmap',
        EventReplay: 'EventReplay',
        SetAssignment: 'SetAssignment',
        SetAssignments: 'SetAssignments',
        ConfigureDeviceAssignment: 'ConfigureDeviceAssignment',
        RemoveAssignment: 'RemoveAssignment',
        ListAssignments: 'ListAssignments',
        ListDeviceAssignmentProfiles: 'ListDeviceAssignmentProfiles'
    }
} as const;
