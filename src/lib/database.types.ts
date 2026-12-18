export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      ai_usage: {
        Row: {
          bucket: string
          count: number
          day: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          count?: number
          day: string
        }
        Update: {
          bucket?: string
          count?: number
          day?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          at: string
          division_id: string | null
          id: number
          new: Json | null
          old: Json | null
          row_id: string
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          at?: string
          division_id?: string | null
          id?: never
          new?: Json | null
          old?: Json | null
          row_id: string
          table_name: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          at?: string
          division_id?: string | null
          id?: never
          new?: Json | null
          old?: Json | null
          row_id?: string
          table_name?: string
        }
        Relationships: []
      }
      division_members: {
        Row: {
          division_id: string
          role: Database['public']['Enums']['division_role']
          user_id: string
        }
        ComputedFields: never
        Insert: {
          division_id: string
          role: Database['public']['Enums']['division_role']
          user_id: string
        }
        Update: {
          division_id?: string
          role?: Database['public']['Enums']['division_role']
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'division_members_division_id_fkey'
            columns: ['division_id']
            isOneToOne: false
            referencedRelation: 'divisions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'division_members_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      divisions: {
        Row: {
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          name: string
        }
        Update: {
          id?: string
          name?: string
        }
        Relationships: []
      }
      job_financials: {
        Row: {
          budget: number
          contract_value: number
          division_id: string
          job_id: string
        }
        ComputedFields: never
        Insert: {
          budget: number
          contract_value: number
          division_id: string
          job_id: string
        }
        Update: {
          budget?: number
          contract_value?: number
          division_id?: string
          job_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'job_financials_division_id_fkey'
            columns: ['division_id']
            isOneToOne: false
            referencedRelation: 'divisions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'job_financials_job_id_fkey'
            columns: ['job_id']
            isOneToOne: true
            referencedRelation: 'job_margins'
            referencedColumns: ['job_id']
          },
          {
            foreignKeyName: 'job_financials_job_id_fkey'
            columns: ['job_id']
            isOneToOne: true
            referencedRelation: 'jobs'
            referencedColumns: ['id']
          },
        ]
      }
      jobs: {
        Row: {
          client_name: string
          created_at: string
          division_id: string
          id: string
          name: string
          site_suburb: string
          status: Database['public']['Enums']['job_status']
        }
        ComputedFields: never
        Insert: {
          client_name: string
          created_at?: string
          division_id: string
          id?: string
          name: string
          site_suburb: string
          status?: Database['public']['Enums']['job_status']
        }
        Update: {
          client_name?: string
          created_at?: string
          division_id?: string
          id?: string
          name?: string
          site_suburb?: string
          status?: Database['public']['Enums']['job_status']
        }
        Relationships: [
          {
            foreignKeyName: 'jobs_division_id_fkey'
            columns: ['division_id']
            isOneToOne: false
            referencedRelation: 'divisions'
            referencedColumns: ['id']
          },
        ]
      }
      materials: {
        Row: {
          amount: number
          description: string
          division_id: string
          id: string
          job_id: string
          purchased_on: string
          supplier: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          description: string
          division_id: string
          id?: string
          job_id: string
          purchased_on?: string
          supplier: string
        }
        Update: {
          amount?: number
          description?: string
          division_id?: string
          id?: string
          job_id?: string
          purchased_on?: string
          supplier?: string
        }
        Relationships: [
          {
            foreignKeyName: 'materials_division_id_fkey'
            columns: ['division_id']
            isOneToOne: false
            referencedRelation: 'divisions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'materials_job_id_fkey'
            columns: ['job_id']
            isOneToOne: false
            referencedRelation: 'job_margins'
            referencedColumns: ['job_id']
          },
          {
            foreignKeyName: 'materials_job_id_fkey'
            columns: ['job_id']
            isOneToOne: false
            referencedRelation: 'jobs'
            referencedColumns: ['id']
          },
        ]
      }
      member_rates: {
        Row: {
          division_id: string
          hourly_rate: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          division_id: string
          hourly_rate: number
          user_id: string
        }
        Update: {
          division_id?: string
          hourly_rate?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'member_rates_user_id_division_id_fkey'
            columns: ['user_id', 'division_id']
            isOneToOne: true
            referencedRelation: 'division_members'
            referencedColumns: ['user_id', 'division_id']
          },
        ]
      }
      profiles: {
        Row: {
          full_name: string
          id: string
          is_admin: boolean
        }
        ComputedFields: never
        Insert: {
          full_name: string
          id: string
          is_admin?: boolean
        }
        Update: {
          full_name?: string
          id?: string
          is_admin?: boolean
        }
        Relationships: []
      }
      timesheets: {
        Row: {
          division_id: string
          hourly_rate: number
          hours: number
          id: string
          job_id: string
          note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database['public']['Enums']['timesheet_status']
          user_id: string
          work_date: string
        }
        ComputedFields: never
        Insert: {
          division_id: string
          hourly_rate: number
          hours: number
          id?: string
          job_id: string
          note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database['public']['Enums']['timesheet_status']
          user_id: string
          work_date: string
        }
        Update: {
          division_id?: string
          hourly_rate?: number
          hours?: number
          id?: string
          job_id?: string
          note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database['public']['Enums']['timesheet_status']
          user_id?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: 'timesheets_division_id_fkey'
            columns: ['division_id']
            isOneToOne: false
            referencedRelation: 'divisions'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'timesheets_job_id_fkey'
            columns: ['job_id']
            isOneToOne: false
            referencedRelation: 'job_margins'
            referencedColumns: ['job_id']
          },
          {
            foreignKeyName: 'timesheets_job_id_fkey'
            columns: ['job_id']
            isOneToOne: false
            referencedRelation: 'jobs'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'timesheets_reviewed_by_fkey'
            columns: ['reviewed_by']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'timesheets_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Views: {
      job_margins: {
        Row: {
          budget: number
          contract_value: number
          division_id: string
          job_id: string
          job_name: string
          labour_cost: number | null
          margin: number | null
          materials_cost: number | null
          over_budget: boolean | null
          status: Database['public']['Enums']['job_status']
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: 'jobs_division_id_fkey'
            columns: ['division_id']
            isOneToOne: false
            referencedRelation: 'divisions'
            referencedColumns: ['id']
          },
        ]
      }
    }
    Functions: {
      approve_timesheet: { Args: { p_id: string }; Returns: undefined }
      consume_ai_quota: { Args: { p_ip: string }; Returns: Json }
      reject_timesheet: {
        Args: { p_id: string; p_note: string }
        Returns: undefined
      }
    }
    Enums: {
      division_role: 'staff' | 'manager'
      job_status: 'quoted' | 'active' | 'complete'
      timesheet_status: 'submitted' | 'approved' | 'rejected'
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] &
        DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] &
        DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      division_role: ['staff', 'manager'],
      job_status: ['quoted', 'active', 'complete'],
      timesheet_status: ['submitted', 'approved', 'rejected'],
    },
  },
} as const
